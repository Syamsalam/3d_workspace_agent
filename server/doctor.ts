import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { CopilotClient, RuntimeConnection } from '@microsoft/copilot-sdk';
import { openQaBox } from './windows-qa.ts';

const available = (name:string,args:string[])=>new Promise<boolean>(resolve=>execFile(name,args,{windowsHide:true,timeout:14000,env:{...process.env,GH_PROMPT_DISABLED:'1'}},error=>resolve(!error)));
const client=new CopilotClient({mode:'coding-agent',github:{useLoggedInUser:true},runtime:RuntimeConnection.forSpawnedStdio({workingDirectory:tmpdir()})});
try {await client.start();const auth=await client.getAuthStatus();console.log(`Copilot runtime: siap / akun ${auth.isAuthenticated?'sudah login':'belum login'}`);}
catch {console.log('Copilot runtime: belum tersedia');}finally{await client.stop().catch(()=>undefined);}
console.log(`Git: ${(await available('git',['--version']))?'siap':'tidak tersedia'}`);
const gh=await available('gh',['--version']);console.log(`GitHub CLI: ${gh?(await available('gh',['auth','status','--hostname','github.com']))?'sudah login':'siap, belum login':'tidak tersedia'}`);
try{
	const box=await openQaBox(AbortSignal.timeout(40000));
	try{const check=await box.run(['-p','process.version'],8000);if(check.code!==0 || check.output.trim()!==process.version)throw Error('Node tidak menyelesaikan probe.');}
	finally{await box.close();}
	console.log(`QA lokal: siap / Node ${process.version} di Windows AppContainer`);
}catch(error){console.log(`QA lokal: belum siap / ${(error as Error).message}`);process.exitCode=1;}