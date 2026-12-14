import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, copyFile, cp, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const source = fileURLToPath(new URL('../tools/qa-host.cs',import.meta.url));
const stdioAdapter = fileURLToPath(new URL('../tools/qa-sync-stdio.cjs',import.meta.url));
let compiled:Promise<string>|undefined;
type Toolchain={node:string;npm:string|null};
let toolchain:Promise<Toolchain>|undefined;

async function prepareToolchain():Promise<Toolchain>{
  const bin=dirname(process.execPath),installed=join(bin,'node_modules','npm');
  const metadata=await readFile(join(installed,'package.json')).catch(()=>Buffer.alloc(0));
  const stamp=createHash('sha256').update(process.execPath).update(process.arch).update(process.version).update(metadata).update(await readFile(stdioAdapter)).digest('hex').slice(0,20);
  const parent=join(process.env.LOCALAPPDATA || tmpdir(),'OfficeAgent','qa-tools');const home=join(parent,`node-${stamp}`);
  const tools={node:join(home,'node.exe'),npm:metadata.length?join(home,'node_modules','npm','bin','npm-cli.js'):null};
  async function ready(){await access(tools.node);await access(join(home,'qa-sync-stdio.cjs'));if(tools.npm)await access(tools.npm);}
  try{await ready();return tools;}catch{}
  await mkdir(parent,{recursive:true});const staging=await mkdtemp(join(parent,'runtime-staging-'));
  try{
    await execute(join(process.env.SystemRoot || 'C:\\Windows','System32','icacls.exe'),[staging,'/grant','*S-1-15-2-1:(OI)(CI)RX','/Q'],{windowsHide:true,timeout:10000});
    await copyFile(process.execPath,join(staging,'node.exe'));
    await copyFile(stdioAdapter,join(staging,'qa-sync-stdio.cjs'));
    if(tools.npm){
      await cp(installed,join(staging,'node_modules','npm'),{recursive:true});
      for(const shim of ['npm.cmd','npx.cmd']){const from=join(bin,shim);if(await access(from).then(()=>true,()=>false))await copyFile(from,join(staging,shim));}
    }
    try{await rename(staging,home);}catch(error){try{await ready();}catch{throw error;}}return tools;
  }finally{await rm(staging,{recursive:true,force:true});}
}

async function buildHost(){
  if(process.platform!=='win32')throw Error('QA lokal memerlukan Windows dengan AppContainer. Tidak ada eksekusi pengganti tanpa isolasi.');
  const hash=createHash('sha256').update(await readFile(source)).digest('hex').slice(0,20);
  const directory=join(process.env.LOCALAPPDATA || tmpdir(),'OfficeAgent','qa-tools',hash);const host=join(directory,'qa-host.exe');
  try{await access(host);return host;}catch{}
  const system=process.env.SystemRoot || 'C:\\Windows';let compiler=join(system,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  try{await access(compiler);}catch{compiler=join(system,'Microsoft.NET','Framework','v4.0.30319','csc.exe');}
  await mkdir(directory,{recursive:true});const output=join(directory,`${randomUUID()}.exe`);
  try{
    await execute(compiler,['/nologo','/optimize+','/target:exe',`/out:${output}`,source],{windowsHide:true,timeout:30000});
    try{await rename(output,host);}catch(error){try{await access(host);}catch{throw error;}}return host;
  }catch(error){const detail=error as {stdout?:string;message?:string};throw Error(`Runner AppContainer tidak siap: ${String(detail.stdout || detail.message).slice(0,600)}`);}
  finally{await rm(output,{force:true}).catch(()=>undefined);}
}

export async function openQaBox(signal:AbortSignal){
  signal.throwIfAborted();const host=await (compiled??=buildHost().catch(error=>{compiled=undefined;throw error;}));
  const tools=await (toolchain??=prepareToolchain().catch(error=>{toolchain=undefined;throw error;}));signal.throwIfAborted();
  const root=await mkdtemp(join(tmpdir(),'lantai-native-qa-'));const project=join(root,'project');const profile=`LantaiQA.${randomUUID().replaceAll('-','')}`;
  let initialized=false;
  async function close(){
    try{if(initialized){await execute(host,['release',profile],{windowsHide:true,timeout:15000});initialized=false;}}
    finally{await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:120});}
  }
  try{
    await execute(host,['init',profile,root],{windowsHide:true,timeout:20000});initialized=true;
    await mkdir(project);await mkdir(join(root,'temp','Packages',profile,'AC','Temp'),{recursive:true});signal.throwIfAborted();
  }catch(reason){await close();throw Error(`Isolasi QA Windows tidak tersedia: ${String((reason as {stderr?:string}).stderr || reason).slice(0,400)}`);}
  async function invoke(args:string[],mode:'offline'|'registry',timeout:number,operation:string){
    signal.throwIfAborted();
    try{
      const pending=execute(host,['run',profile,root,tools.node,mode,String(timeout),...args],{cwd:dirname(host),signal,windowsHide:true,encoding:'utf8',timeout:timeout+5000,maxBuffer:1600000});
      pending.child.stdin?.on('error',()=>undefined);pending.child.stdin?.end();const {stdout,stderr}=await pending;
      return {code:0,output:`${stdout}${stderr?'\n'+stderr:''}`};
    }catch(reason){
      signal.throwIfAborted();const error=reason as {code?:number|string;stderr?:string;stdout?:string;message?:string};
      const infra=error.code===125 && error.stderr?.includes('QA_INFRA:');
      if(infra && error.stderr?.trimEnd().endsWith('QA_INFRA: QA exceeded its time limit.')){
        const last=[...(error.stdout??'').matchAll(/^[ \t]*(?:# Subtest: |(?:not )?ok \d+ - )([^\r\n]+)/gm)].at(-1)?.[1];
        const progress=last?.replace(/[\x00-\x1f\x7f]/g,' ').replace(/(?:Bearer\s+|gh[pousr]_|github_pat_)[\w.-]+/gi,'[redacted]').slice(0,160);
        throw Error(`Runner AppContainer: ${operation} melebihi batas ${timeout/1000} detik. Proses dihentikan.${progress?` Tes terakhir yang dilaporkan: ${progress}.`:''}`);
      }
      if(typeof error.code!=='number' || infra)throw Error(`Runner AppContainer (${operation}): ${String(error.stderr || error.message).slice(-600)}`);
      return {code:error.code,output:`${error.stdout || ''}\n${error.stderr || ''}`};
    }
  }
  return {
    project, close,
    run:(args:string[],timeout=90000)=>invoke(args,'offline',timeout,args.includes('--test')?'node --test':'node'),
    installLocked:async()=>{
      if(!tools.npm)throw Error('QA dengan dependensi memerlukan instalasi Node.js Windows yang menyertakan npm.');
      return invoke([tools.npm,'ci','--ignore-scripts','--no-audit','--no-fund','--registry=https://registry.npmjs.org/','--fetch-retries=1','--fetch-timeout=20000'],'registry',150000,'npm ci');
    },
    npmScript:async(name:'test'|'build')=>{
      if(!tools.npm)throw Error('Skrip proyek memerlukan instalasi Node.js Windows yang menyertakan npm.');
      return invoke([tools.npm,'--offline','run',name],'offline',120000,`npm run ${name}`);
    },
  };
}