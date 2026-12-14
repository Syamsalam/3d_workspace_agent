import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { projectTools } from '../server/github.ts';
import { openQaBox } from '../server/windows-qa.ts';
import type { Run } from '../shared/office.ts';

test('real Git: create once, review exact revision, push feature only, recover existing PR',async context=>{
  const root=await mkdtemp(join(tmpdir(),'lantai-test-')); const origin=join(root,'upstream.git');const id=randomUUID(); const signal=AbortSignal.timeout(150000);
  const checkRegistry=process.env.OFFICE_QA_CHECK_REGISTRY==='1';
  const git=(cwd:string,args:string[],input='')=>execFileSync('git',['-c','user.name=Studio Test','-c','user.email=test@localhost',...args],{cwd,input,encoding:'utf8',windowsHide:true}).trim();
  let created=0,opened=0,prRevision='';const repo='studio/test';
  const tools=projectTools(join(root,'work'),{origin:()=>origin,github:async args=>{
    if(args[0]==='auth')return '';
    if(args[0]==='repo'&&args[1]==='view'){if(!created)throw Error('HTTP 404');return JSON.stringify({nameWithOwner:repo,description:`Lantai Studio project ${id}`,isPrivate:true,viewerPermission:'WRITE',defaultBranchRef:{name:'main'}});}
    if(args[0]==='repo'&&args[1]==='create'){assert.ok(args.includes('--private'));created++;return '';}
    if(args[1]==='list')return JSON.stringify(opened?[{url:`https://github.com/${repo}/pull/1`,headRefOid:prRevision,isCrossRepository:false}]:[]);
    if(args[1]==='create'){opened++;prRevision=git(origin,['rev-parse',`refs/heads/studio/${id}`]);return `https://github.com/${repo}/pull/1`;}
    throw Error('Unexpected GitHub action');
  }});
  try{
    await mkdir(origin);git(origin,['init','-q','--bare','-b','main']);const tree=git(origin,['mktree']);const base=git(origin,['commit-tree',tree,'-m','Initial']);git(origin,['update-ref','refs/heads/main',base]);
    const run:Run={id,topic:'Example',status:'running',stage:'prepare',created:'',evidence:[],candidates:[{id:'one',status:'approved',title:'Sample feature',feature:'Example',problem:'',audience:'',alternative:'',risk:'',evidenceIds:[]}],candidateId:'one',notes:[],artifacts:{},logs:[],repairs:0,attempts:0,target:{repo,base:'',kind:'new'}};
    run.target!.base=await tools.prepare(run,signal);await tools.prepare(run,signal);assert.equal(created,1);run.stage='fullstack';
    const manifest={name:'studio-example',version:'1.0.0',scripts:{test:'node --test --test-concurrency=1',build:'node --check sum.mjs',preinstall:'node -e "process.exit(17)"'},...(checkRegistry?{dependencies:{'is-number':'7.0.0'}}:{})};
    const files=[{path:'sum.mjs',content:'export const sum = (left, right) => left + right;\n'},{path:'sum.test.mjs',content:"import test from 'node:test'; import assert from 'node:assert/strict'; import {sum} from './sum.mjs'; test('addition',()=>assert.equal(sum(2,3),5));\n"},{path:'package.json',content:JSON.stringify(manifest)}];
    if(checkRegistry){
      files[1].content+="import isNumber from 'is-number'; test('locked dependency',()=>assert.equal(isNumber(5),true));\n";
      files.push({path:'package-lock.json',content:JSON.stringify({lockfileVersion:3,packages:{'':{name:manifest.name,version:manifest.version,dependencies:manifest.dependencies},'node_modules/is-number':{version:'7.0.0',resolved:'https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz',integrity:'sha512-41Cifkg6e8TylSpdtTpeLVMqvSBEVzTttHvERD741+pnZ8ANv0004MRL43QKPDlK9cGvNp6NZWZUBlbGXYxxng=='}}})});
    }
    await tools.apply(run,{summary:'Implement sum',files},signal);
    assert.match((await tools.context(run,signal)).files['sum.mjs'],/left \+ right/);
    const checkout=join(root,'work',id);const revision=git(checkout,['rev-parse',`refs/heads/studio/${id}`]);
    if(process.platform!=='win32'){await assert.rejects(tools.test(run,signal),/Windows/);return;}
    run.review=await tools.test(run,signal);assert.equal(run.review.passed,true,run.review.report);assert.equal(run.review.qaRevision,revision);assert.match(run.review.report,/AppContainer/);assert.match(run.review.report,/npm run test \/ exit 0/);assert.match(run.review.report,/npm run build \/ exit 0/);context.diagnostic(`QA Windows: ${revision.slice(0,12)} passed`);
    if(checkRegistry){assert.match(run.review.report,/npm ci --ignore-scripts: exit 0/);assert.match(run.review.report,/ok 2 - locked dependency/);context.diagnostic('Verified npm registry install, using the locked package during offline tests.');}
    run.approvedRevision='different';await assert.rejects(tools.publish(run,signal),/Revisi berubah/);assert.equal(opened,0);
    run.approvedRevision=revision;assert.match(await tools.publish(run,signal),/pull\/1$/);await tools.publish(run,signal);assert.equal(opened,1);assert.equal(git(origin,['rev-parse','main']),base);
    await tools.apply(run,{summary:'Regression',files:[{path:'sum.mjs',content:'export const sum = () => 0;\n'}]},signal);
    run.review=await tools.test(run,signal);assert.equal(run.review.passed,false);assert.notEqual(run.review.revision,revision);assert.match(run.review.report,/not ok/);await assert.rejects(tools.publish(run,signal),/Revisi berubah/);assert.equal(opened,1);
    run.target!.kind='existing';await tools.prepare({...run,id:randomUUID()},signal);assert.equal(created,1);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('a Node CLI invoked with spawnSync can return captured output inside AppContainer',{skip:process.platform!=='win32'},async()=>{
  const box=await openQaBox(AbortSignal.timeout(90000));
  try{
    await writeFile(join(box.project,'summary.cjs'),"process.stdout.write('summary'); process.stderr.write('diagnostic'); process.exitCode=7;\n");
    await writeFile(join(box.project,'summary.test.cjs'),`const test=require('node:test');const assert=require('node:assert/strict');const {spawnSync}=require('node:child_process');
test('real CLI exit status and streams',()=>{const child=spawnSync(process.execPath,['summary.cjs'],{encoding:'utf8'});assert.ifError(child.error);assert.equal(child.status,7);assert.equal(child.stdout,'summary');assert.equal(child.stderr,'diagnostic');});`);
    const result=await box.run(['--test','--test-isolation=none','--test-concurrency=1','--test-reporter=tap','--','summary.test.cjs'],6000);
    assert.equal(result.code,0,result.output);assert.match(result.output,/ok 1 - real CLI exit status and streams/);
    await writeFile(join(box.project,'echo.cjs'),"process.stdout.write(require('node:fs').readFileSync(0));\n");
    await writeFile(join(box.project,'io.mjs'),`import {execFileSync,execSync,spawnSync} from 'node:child_process';
  import assert from 'node:assert/strict';import {readdirSync} from 'node:fs';import {tmpdir} from 'node:os';
  const bytes=Buffer.from([0,31,255]);assert.deepEqual(execFileSync(process.execPath,['echo.cjs'],{input:bytes}),bytes);
  assert.equal(execSync('node -p "6*7"',{encoding:'utf8'}).trim(),'42');
  assert.throws(()=>execFileSync(process.execPath,['summary.cjs'],{encoding:'utf8',stdio:'pipe'}),error=>error.status===7 && error.stdout==='summary' && error.stderr==='diagnostic');
  const over=spawnSync(process.execPath,['-p','123456'],{encoding:'utf8',maxBuffer:3});assert.equal(over.error.code,'ENOBUFS');assert.equal(over.stdout,'123');
  assert.equal(spawnSync('lantai-absent-command-38bb.exe',[]).error.code,'ENOENT');assert.deepEqual(readdirSync(tmpdir()).filter(name=>name.startsWith('stdio-')),[]);`);
    const io=await box.run(['io.mjs'],8000);assert.equal(io.code,0,io.output);
    await writeFile(join(box.project,'waiting.test.cjs'),`const test=require('node:test');test('finished marker',()=>{});test('pending',()=>new Promise(()=>{setInterval(()=>{},5000);}));`);
    await assert.rejects(box.run(['--test','--test-reporter=tap','waiting.test.cjs'],2000),/node --test melebihi batas 2 detik/);
  }finally{await box.close();}
});

test('QA offline cannot access a host-private file, host environment or loopback service',{skip:process.platform!=='win32'},async()=>{
  const signal=AbortSignal.timeout(30000);const probe=await mkdtemp(join(tmpdir(),'lantai-private-'));const sentinel=join(probe,'sentinel.txt');
  const server=createServer((_req,res)=>{hits++;res.end('unexpected');});let hits=0;const previous=process.env.QA_HOST_SENTINEL;
  try{
    const identity=execFileSync('whoami',['/user','/fo','csv','/nh'],{encoding:'utf8'}).match(/S-1-[\d-]+/)?.[0];assert.ok(identity);
    execFileSync('icacls.exe',[probe,'/inheritance:r','/grant:r',`*${identity}:(OI)(CI)F`],{windowsHide:true});
    await writeFile(sentinel,'private test fixture');process.env.QA_HOST_SENTINEL='fixture only';
    await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});const address=server.address();assert.ok(address && typeof address==='object');
    const box=await openQaBox(signal);
    try{
      const code=`import {readFileSync,writeFileSync} from 'node:fs';let privateRead=false,connected=false;try{readFileSync(process.argv[1]);privateRead=true;}catch{}try{await fetch(process.argv[2],{signal:AbortSignal.timeout(2000)});connected=true;}catch{}writeFileSync('local.txt','ok');console.log(JSON.stringify({privateRead,connected,leaked:Boolean(process.env.QA_HOST_SENTINEL),own:readFileSync('local.txt','utf8')}));`;
      const result=await box.run(['--input-type=module','-e',code,sentinel,`http://127.0.0.1:${address.port}`],8000);assert.equal(result.code,0,result.output);assert.deepEqual(JSON.parse(result.output),{privateRead:false,connected:false,leaked:false,own:'ok'});assert.equal(hits,0);
    }finally{await box.close();}
  }finally{if(previous===undefined)delete process.env.QA_HOST_SENTINEL;else process.env.QA_HOST_SENTINEL=previous;await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(probe,{recursive:true,force:true});}
});