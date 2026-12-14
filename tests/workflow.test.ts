import assert from 'node:assert/strict';
import test from 'node:test';
import { Ledger, Office, type WorkerInputs } from '../server/workflow.ts';
import { validPath } from '../server/github.ts';
import type { Target, Evidence } from '../shared/office.ts';

function fixture(pass = true) {
  const ledger = new Ledger(':memory:'); const effects: string[] = [];
  const target: Target = { kind: 'new', repo: 'sample/studio', base: '' };
  const evidence: Evidence[] = [ { id: 'one', source: 'Ask HN', title: 'Release notes', url: 'https://news.ycombinator.com/item?id=1', fetched: '', excerpt: 'a' }, { id: 'two', source: 'GitHub Issues', title: 'Missing migration', url: 'https://github.com/x/y/issues/1', fetched: '', excerpt: 'b' } ];
  const tools: WorkerInputs = { collect: async targets => ({ evidence:evidence.map(item=>({...item,queries:[targets[0].query]})), notes: [] }), ask: async (role,_task,input) => {
    if(role!=='pm')return {summary:'Artifact hasil pekerjaan',files:[]};
    const phase=input as {phase?:string;intent?:string};
    if(phase.phase==='plan')return {title:'Hambatan rilis aplikasi',tracks:[
      {format:'desktop',audience:'Tim rilis',question:'Bagaimana tim kehilangan ringkasan rilis?',query:phase.intent==='discover'?'migration notes':'upgrade summaries',symptomQuery:'missing migration instructions',community:'stackoverflow'},
      {format:'pwa',audience:'Tim lapangan',question:'Bagaimana lokasi dibagikan saat offline?',query:'offline field mapping',community:'gis'}]};
    return {ideas:[{title:'Release digest',audience:'teams',problem:'missing notes',feature:'digest',alternative:'manual',risk:'bias',evidenceIds:['one','two']}]};
  }, projects: {
    prepare: async run => { effects.push(`prepare:${run.target?.kind}`); return 'main'; }, context: async () => ({ files: {}, paths: [] }), apply: async () => {},
    test: async () => ({ revision: 'abc', qaRevision: 'abc', diff: '+hasil', base: 'main', branch: 'studio/feature', passed: pass, report: pass ? 'pass' : 'failure' }), publish: async () => { effects.push('publish'); return 'https://github.com/sample/studio/pull/1'; },
  } };
  const office = new Office(ledger, tools);
  return { ledger, tools, office, effects, target };
}
test('reject and request more research never start a repository', async () => {
  const { office, ledger, effects } = fixture(); const id = office.start(); await office.work;
  office.decision(id, ledger.get()!.candidates[0].id, 'rework'); await office.work;
  office.decision(id, ledger.get()!.candidates.at(-1)!.id, 'reject'); assert.equal(ledger.get()?.status, 'closed'); assert.deepEqual(effects, []);
});
for (const kind of ['new','existing'] as const) test(`approval to one PR: ${kind}`, async () => {
  const { office, ledger, effects, target } = fixture(); target.kind = kind; const id = office.start(); await office.work;
  const idea = ledger.get()!.candidates[0].id; office.decision(id, idea, 'approve', target); office.decision(id, idea, 'approve', target); await office.work;
  assert.equal(ledger.get()?.status, 'review'); assert.deepEqual(effects, [`prepare:${kind}`]); assert.throws(() => office.publish(id,'different'));
  office.publish(id,'abc'); office.publish(id,'abc'); await office.work; office.publish(id,'abc'); assert.deepEqual(effects, [`prepare:${kind}`, 'publish']);
});
test('failed QA cannot reach publisher; interrupted work needs explicit retry', async () => {
  const { office, ledger, effects, target, tools } = fixture(false); const id = office.start(); await office.work;
  office.decision(id, ledger.get()!.candidates[0].id, 'approve', target); await office.work; assert.equal(ledger.get()?.status, 'blocked'); assert.throws(() => office.publish(id,'abc'));
  const run = ledger.get()!; run.status = 'running'; ledger.save(run); new Office(ledger, tools); assert.equal(ledger.get()?.status,'blocked'); assert.deepEqual(effects,['prepare:new']);
});
test('sensitive and invalid Windows paths are rejected', () => {
  for (const path of ['../foo.js','C:/outside.js','lib/.git/config','NUL.js','lib/secret.json','src\\etc.js','a:stream.js']) assert.equal(validPath(path), false);
  assert.equal(validPath('src/lib/main.test.mjs'),true);
});

test('Copilot failure and cancellation never invent a candidate or start delivery',async()=>{
  const {ledger,tools,effects}=fixture();const office=new Office(ledger,{...tools,ask:async()=>{throw Error('Copilot unavailable');}});const id=office.start();await office.work;
  assert.equal(ledger.get()?.status,'blocked');assert.deepEqual(ledger.get()?.candidates,[]);office.cancel(id);
  const next=office.start();office.cancel(next);await office.work;assert.equal(ledger.get()?.status,'cancelled');assert.deepEqual(effects,[]);
});

test('PM receives same-track packets, source aliases round-trip, and rework searches with a new plan',async()=>{
  const {ledger,tools,effects}=fixture();const focuses:string[]=[];let calls=0;
  const office=new Office(ledger,{...tools,collect:async(targets,signal)=>{
    focuses.push(targets[0].query);assert.equal(targets[0].symptomQuery,'missing migration instructions');return tools.collect!(targets,signal);
  },ask:async(role,task,input,signal)=>{
    if((input as {phase?:string}).phase==='plan')return tools.ask!(role,task,input,signal);
    const data=input as {groups:{reports:{id:string}[]}[]};assert.deepEqual(data.groups[0].reports.map(item=>item.id),['E1','E2']);
    calls++;const original=await tools.ask!(role,task,input,signal) as {ideas:{evidenceIds:string[]}[]};original.ideas[0].evidenceIds=['E1','E2'];return original;
  }});
  const id=office.start();await office.work;
  assert.equal(ledger.get()?.status,'decision');assert.deepEqual(ledger.get()?.candidates[0].evidenceIds,['one','two']);
  office.decision(id,ledger.get()!.candidates[0].id,'rework');await office.work;
  assert.deepEqual(focuses,['migration notes','upgrade summaries']);assert.equal(calls,2);assert.deepEqual(effects,[]);
});

test('unrelated reports close with an explanation, without a proposal model turn',async()=>{
  const {ledger,tools,effects}=fixture();let asked=false;
  const office=new Office(ledger,{...tools,collect:async(targets,signal)=>{const batch=await tools.collect!(targets,signal);return {...batch,evidence:batch.evidence.map((item,index)=>({...item,queries:[targets[index].query]}))};},ask:async(role,task,input,signal)=>{
    if((input as {phase?:string}).phase==='plan')return tools.ask!(role,task,input,signal);asked=true;return {ideas:[]};
  }});
  office.start();await office.work;assert.equal(ledger.get()?.status,'closed');assert.match(ledger.get()?.research?.summary??'',/tidak ada pasangan/);assert.equal(asked,false);assert.deepEqual(effects,[]);
});

test('one-platform citations fail; a focused follow-up on the same ID accepts only a real cross-platform pair',async()=>{
  const {ledger,tools,effects}=fixture();const focuses:string[]=[];let calls=0;
  const office=new Office(ledger,{...tools,collect:async(targets,signal)=>{focuses.push(targets[0].query);const batch=await tools.collect!(targets,signal);const second=batch.evidence[1];return {...batch,evidence:[...batch.evidence,{...second,id:'three',url:'https://github.com/x/q/issues/3',title:'Another GitHub repository'}]};},ask:async(role,task,input,signal)=>{
    if((input as {phase?:string}).phase==='plan')return tools.ask!(role,task,input,signal);
    const answer=await tools.ask!(role,task,input,signal) as {ideas:Record<string,unknown>[]};const options=(input as {groups:{options:{pairId:string;refs:string[]}[]}[]}).groups[0].options;
    assert.ok(options.every(option=>!(option.refs.includes('E2')&&option.refs.includes('E3'))));calls++;
    if(calls===1){answer.ideas[0].evidenceIds=['E2','E3'];}else{delete answer.ideas[0].evidenceIds;answer.ideas[0].pairId=options[0].pairId;}return answer;
  }});
  const id=office.start();await office.work;assert.equal(ledger.get()?.status,'closed');assert.equal(ledger.get()?.candidates.length,0);
  assert.equal(office.deepen(id),id);await office.work;assert.equal(ledger.get()?.status,'decision');assert.deepEqual(focuses,['migration notes','upgrade summaries']);assert.deepEqual(ledger.get()?.candidates[0].evidenceIds,['one','two']);
  assert.throws(()=>office.deepen(id));assert.equal(ledger.snapshot().history.length,1);assert.deepEqual(effects,[]);
});

for(const legacy of [false,true])test(`retry a prepared QA snapshot without a second QA model call (legacy=${legacy})`,async()=>{
  const {ledger,tools,effects,target}=fixture();let authorCalls=0,executions=0;
  const options:WorkerInputs={...tools,ask:async(role,task,input,signal)=>{if(role==='qa')authorCalls++;return tools.ask!(role,task,input,signal);},
    projects:{...tools.projects,test:async(run,signal)=>{if(++executions===1)throw Error('Runner sementara tidak tersedia');return tools.projects.test(run,signal);}}};
  const studio=new Office(ledger,options);const id=studio.start();await studio.work;
  studio.decision(id,ledger.get()!.candidates[0].id,'approve',target);await studio.work;
  const blocked=ledger.get()!;assert.equal(blocked.status,'blocked');assert.equal(blocked.stage,'qa');assert.equal(blocked.qaPrepared,true);
  if(legacy){delete blocked.qaPrepared;ledger.save(blocked);}
  const resumed=new Office(ledger,options);resumed.retry(id);await resumed.work;
  assert.equal(ledger.get()?.status,'review');assert.equal(authorCalls,1);assert.equal(executions,2);assert.deepEqual(effects,['prepare:new']);ledger.db.close();
});