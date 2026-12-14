import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { z } from 'zod';
import { forumLink, type ForumLink, type ForumSource } from '../shared/office.ts';

export type DiscoverForums = (query:string, source:ForumSource, signal:AbortSignal)=>Promise<string[]>;
const envelope=z.object({schema_version:z.literal(1),channel:z.literal('web'),action:z.literal('search'),ok:z.boolean(),
  backend:z.string().nullable(),items:z.array(z.object({url:z.string().nullable()})).max(12),
  error:z.object({code:z.string(),hint:z.string().nullish(),retry_after_seconds:z.number().nonnegative().optional()}).nullable(),
  meta:z.object({attempts:z.array(z.object({retry_after_seconds:z.number().nonnegative().optional()})).optional()}).optional()});

export class ReachFailure extends Error {
  code:string; retryAfterSeconds:number;
  constructor(code:string,retryAfterSeconds=0){
    const notes:Record<string,string>={NEED_SETUP:'runtime lokal belum siap; jalankan .\\studio.ps1 reach.',
      NEED_LOGIN:'akses memerlukan login; Ari tidak menggunakan akun browser.',PLATFORM_BLOCKED:'akses publik dibatasi.',
      RATE_LIMITED:'batas permintaan tercapai.',BUSY:'kanal sedang sibuk.',TIMEOUT:'waktu pencarian habis.',
      BAD_INPUT:'permintaan publik tidak valid.',BAD_OUTPUT:'format respons tidak dikenali.',UPSTREAM_BROKEN:'layanan pencarian publik tidak tersedia.'};
    super(`Agent-Reach: ${notes[code]??'pencarian tidak berhasil.'}`);this.code=code;this.retryAfterSeconds=retryAfterSeconds;
  }
}

export const discoverForums:DiscoverForums=async(query,source,signal)=>{
  signal.throwIfAborted();
  if(query.length>85 || !/^[a-z0-9][a-z0-9.+#-]{0,34}(?: [a-z0-9][a-z0-9.+#-]{0,34}){1,4}$/i.test(query))throw new ReachFailure('BAD_INPUT');
  const local=process.env.LOCALAPPDATA;
  if(!local)throw new ReachFailure('NEED_SETUP');
  const root=join(local,'OfficeAgent'), exe=join(root,'agent-reach','Scripts','agent-reach.exe');
  const env:NodeJS.ProcessEnv={PYTHONIOENCODING:'utf-8',PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1',PYTHONSAFEPATH:'1'};
  for(const key of ['SystemRoot','WINDIR','TEMP','TMP','LOCALAPPDATA','APPDATA','USERPROFILE'])if(process.env[key])env[key]=process.env[key];
  // Only an anonymous, fixed discovery route. Never give the model a CLI, URLs, credentials or browser access.
  const site=source==='Reddit'?'reddit.com/r/':'v2ex.com/t/';
  const args=['web','search',`${query} site:${site}`,'--backend','exa','--limit','3','--timeout','15'];
  const {stdout,failed}=await new Promise<{stdout:string;failed:boolean}>((resolve,reject)=>{
    execFile(exe,args,{cwd:root,env,signal,timeout:22000,maxBuffer:768*1024,encoding:'utf8',windowsHide:true,shell:false},(err,output)=>{
      if(signal.aborted){reject(signal.reason);return;}
      if(err && err.code!==1){reject(new ReachFailure(err.code==='ENOENT'?'NEED_SETUP':err.killed?'TIMEOUT':'UPSTREAM_BROKEN'));return;}
      resolve({stdout:output,failed:Boolean(err)});
    }).stdin?.end();
  });
  let raw:unknown;try{raw=JSON.parse(stdout);}catch{throw new ReachFailure('BAD_OUTPUT');}
  const parsed=envelope.safeParse(raw);if(!parsed.success)throw new ReachFailure('BAD_OUTPUT');
  const data=parsed.data;if(!data.ok){
    const wait=Number(/wait\s+(\d+)\s+seconds?/i.exec(data.error?.hint??'')?.[1]??0);
    throw new ReachFailure(data.error?.code??'UPSTREAM_BROKEN',Math.max(wait,data.error?.retry_after_seconds??0,...(data.meta?.attempts??[]).map(a=>a.retry_after_seconds??0)));
  }
  if(failed || data.backend!=='exa' || data.error)throw new ReachFailure('BAD_OUTPUT');
  return data.items.flatMap(item=>item.url?[item.url]:[]);
};

const listing=z.tuple([z.object({data:z.object({children:z.array(z.object({kind:z.string(),data:z.unknown()}))})})]).rest(z.unknown());
const post=z.object({id:z.string(),title:z.string(),selftext:z.string(),permalink:z.string(),is_self:z.literal(true),
  created_utc:z.number().int().positive(),crosspost_parent:z.string().nullish(),crosspost_parent_list:z.array(z.unknown()).optional(),
  subreddit_type:z.string().optional(),removed_by_category:z.string().nullish()});
const topic=z.array(z.object({id:z.number().int().positive(),title:z.string(),content:z.string(),url:z.string(),created:z.number().int().positive()}));

export async function readForumReport(link:ForumLink,get:(url:string)=>Promise<string>){
  if(link.source==='Reddit'){
    const raw=await get(`https://www.reddit.com/comments/${link.id}.json?raw_json=1&limit=0`);
    const data=listing.parse(JSON.parse(raw))[0].data.children.find(child=>child.kind==='t3');
    const parsed=post.safeParse(data?.data);if(!parsed.success)return null;
    const p=parsed.data, body=p.selftext.trim();
    if(p.id!==link.id || forumLink(`https://www.reddit.com${p.permalink}`)?.id!==link.id || p.crosspost_parent ||
      p.crosspost_parent_list?.length || p.removed_by_category || (p.subreddit_type && p.subreddit_type!=='public') ||
      !body || /^\[(deleted|removed)\]$/i.test(body))return null;
    return {title:p.title,body,published:new Date(p.created_utc*1000).toISOString()};
  }
  const raw=await get(`https://www.v2ex.com/api/topics/show.json?id=${link.id}`);
  const p=topic.parse(JSON.parse(raw)).find(item=>String(item.id)===link.id && forumLink(item.url)?.url===link.url);
  return p?.content.trim()?{title:p.title,body:p.content,published:new Date(p.created*1000).toISOString()}:null;
}
