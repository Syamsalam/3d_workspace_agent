import assert from 'node:assert/strict';
import test from 'node:test';
import { makeApi } from '../server/api.ts';
import { Ledger, Office } from '../server/workflow.ts';
import { projectTools } from '../server/github.ts';

test('one owner assignment without a topic lets the PM plan and search before any project decision',async()=>{
  const ledger=new Ledger(':memory:');const calls:string[]=[];
  const tracks=[
    {format:'pwa',audience:'Petugas lapangan',question:'Di mana pencatatan lokasi terputus saat jaringan hilang?',query:'offline field mapping',community:'gis'},
    {format:'desktop',audience:'Pengelola dokumen',question:'Mengapa salinan lokal sulit direkonsiliasi?',query:'duplicate document detection',community:'superuser'},
  ];
  const office=new Office(ledger,{projects:projectTools('unused'),ask:async(role)=>{calls.push(role);return {title:'Pekerjaan tanpa koneksi',tracks};},collect:async(input)=>{
    calls.push('collect');assert.deepEqual(input,tracks.map(({query,community})=>({query,community})));return {evidence:[],notes:[]};
  }});
  const app=makeApi(office);
  try{
    const session=await app.inject({url:'/api/session',headers:{host:'localhost','x-studio-client':'lantai'}});
    const headers={host:'localhost',cookie:String(session.headers['set-cookie']).split(';')[0],'x-studio-client':'lantai',origin:'http://localhost'};
    const accepted=await app.inject({method:'POST',url:'/api/research',headers,payload:{}});
    assert.equal(accepted.statusCode,202);await office.work;
    assert.deepEqual(calls,['pm','collect']);assert.equal(ledger.get()?.topic,'Pekerjaan tanpa koneksi');
    assert.deepEqual(ledger.get()?.research?.plan?.tracks,tracks);assert.equal(ledger.get()?.status,'closed');assert.equal(ledger.get()?.target,undefined);
  }finally{await app.close();ledger.db.close();}
});

test('only same-origin owner can mutate; empty office has no fictional jobs', async () => {
  const ledger = new Ledger(':memory:'); const office = new Office(ledger,{ projects:projectTools('unused'), collect:async () => ({evidence:[], notes:[]}) }); const app = makeApi(office);
  try {
    assert.equal((await app.inject({url:'/api/office'})).statusCode,403);
    assert.equal((await app.inject({url:'/api/session',headers:{host:'evil.invalid','x-studio-client':'lantai'}})).statusCode,403);
    const result = await app.inject({url:'/api/session',headers:{host:'localhost','x-studio-client':'lantai'}}); assert.equal(result.statusCode,200);
    const headers = { host:'localhost',cookie:String(result.headers['set-cookie']).split(';')[0], 'x-studio-client':'lantai', origin:'http://localhost' };
    assert.equal((await app.inject({url:'/api/office',headers})).json().run,null);
    assert.equal((await app.inject({method:'POST',url:'/api/research',headers:{...headers,origin:'https://remote.invalid'},payload:{}})).statusCode,403);
    assert.equal((await app.inject({method:'POST',url:'/api/research',headers,payload:{topic:'Release tools'}})).statusCode,400);
    assert.equal(ledger.get(),null);
  } finally { await app.close(); ledger.db.close(); }
});