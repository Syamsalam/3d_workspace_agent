import { load } from 'cheerio';
import robotsParser from 'robots-parser';
import { z } from 'zod';
import { communities, productFormats, sourcePlatform, hasEvidence, independentReports, forumLink, type ForumLink, type ForumSource, type Community, type Evidence, type Idea, type ProductFormat, type ResearchPlan, type ResearchTrack, type SearchTarget } from '../shared/office.ts';
import { readForumReport, ReachFailure, type DiscoverForums } from './agent-reach.ts';

const agent = 'LantaiStudioResearch/1.0';
const hosts = new Set(['hn.algolia.com', 'api.github.com', 'api.stackexchange.com', 'github.blog','www.reddit.com','www.v2ex.com']);
const filler = new Set('a an of how to for the in with and on global developer developers devtools tool tools software saas digital product produk project proyek idea ideas ide peluang masalah solusi aplikasi riset cari carikan fokus tentang untuk pada yang di ke dan atau dengan dari dalam saya ingin buat buatkan bantu tim pengguna kendala sering pain point points bukti contoh alternatif lain lebih spesifik'.split(' '));
const keyOf = (value:string) => value.toLowerCase().replace(/^ask hn:\s*/i, '').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function searchTerms(topic: string) {
  const query = topic.toLowerCase().replace(/https?:\/\/\S+|\S+@\S+|\b[\w-]+:\S+|(?:github_pat_|gh[pousr]_)[a-z0-9_]+/gi,' ')
    .replace(/(?:tes|pengujian|uji)(?: yang)? (?:tidak stabil|flaky)|flaky (?:tes|pengujian)\b/g,'flaky tests')
    .replace(/konflik (?:dependensi|ketergantungan|versi paket)/g,'dependency conflicts').replace(/migrasi (?:basis data|database)/g,'database migrations')
    .replace(/batas (?:permintaan|kuota) api/g,'api rate limits').replace(/build (?:yang )?lambat/g,'slow build').replace(/gagal/g,'failure');
  return [...new Set(keyOf(query).split(' ').filter(word=>word.length>1 && !filler.has(word)))].slice(0,5);
}
type Client = { pauses: Map<string,number>; cache: Map<string,{until:number; records:Evidence[]}>; discovery:Map<string,{until:number;links:ForumLink[]}> };
const clients = new WeakMap<typeof fetch,Client>();
function clientFor(transport:typeof fetch) {
  let state=clients.get(transport);if(!state){state={pauses:new Map(),cache:new Map(),discovery:new Map()};clients.set(transport,state);}return state;
}
const text = (value: string, limit: number) => value.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[email]').replace(/(?:github_pat_|gh[pousr]_)[a-zA-Z0-9_]+/g, '[redacted]').replace(/\s+/g, ' ').trim().slice(0, limit);
const plain = (value: string, limit: number) => {const html=load(value,null,false);html('script,style,pre,noscript').remove();html('p,li,br,h2,h3').append(' ');return text(html.text(),limit);};
const stem = (word:string) => word.replace(/ies$/,'y').replace(/s$/,'');
function relevance(query:string, title:string, body:string) {
  const tokens=(value:string)=>new Set(keyOf(value).split(' ').map(stem));const inTitle=tokens(title),anywhere=tokens(`${title} ${body}`);
  const terms=[...tokens(query)];return terms.every(term=>anywhere.has(term))?1+terms.filter(term=>inTitle.has(term)).length:0;
}
function endpoint(base:string,params:Record<string,string>) {const url=new URL(base);url.search=new URLSearchParams(params).toString();return url.href;}
function reportLinks(body:string) {return [...new Set((body.match(/https?:\/\/(?:github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+|(?:stackoverflow\.com|superuser\.com|(?:webapps|gis|datascience)\.stackexchange\.com)\/(?:q|questions)\/\d+|news\.ycombinator\.com\/item\?id=\d+|(?:(?:www|old)\.)?reddit\.com\/(?:r\/[\w]+\/)?comments\/[a-z\d]+|redd\.it\/[a-z\d]+|(?:www\.)?v2ex\.com\/t\/\d+)/gi)??[]).map(link=>link.toLowerCase()))].slice(0,8);}

const formatSchema=z.enum(Object.keys(productFormats) as [ProductFormat,...ProductFormat[]]);
const communitySchema=z.enum(Object.keys(communities) as [Community,...Community[]]);
const phraseSchema=z.string().trim().min(3).max(85).regex(/^[a-z0-9][a-z0-9 .+#-]*$/i).transform(value=>searchTerms(value).join(' ')).refine(value=>value.split(' ').filter(Boolean).length>=2);
const trackSchema=z.object({format:formatSchema,audience:z.string().trim().min(3).max(180),question:z.string().trim().min(5).max(320),
  query:phraseSchema,symptomQuery:phraseSchema.optional(),community:communitySchema});
const planSchema=z.object({title:z.string().trim().min(4).max(120),tracks:z.array(trackSchema).min(1).max(3)});
export function readResearchPlan(raw:unknown,initial:boolean,previous:string[]):ResearchPlan {
  const parsed=planSchema.safeParse(raw);
  if(!parsed.success)throw Error('Rencana pencarian PM tidak valid. Setiap jalur perlu pengguna, pertanyaan, kata kunci konkret, bentuk produk dan komunitas yang didukung.');
  const plan=parsed.data;const queries=new Set(plan.tracks.map(track=>track.query));
  if(queries.size!==plan.tracks.length || ![...queries].some(query=>!previous.includes(query)))throw Error('PM perlu menyusun kata kunci pencarian baru, bukan mengulang kueri yang sama.');
  if(initial && new Set(plan.tracks.map(track=>track.format).filter(format=>format!=='saas')).size<2)throw Error('Rencana awal PM harus menjajaki sedikitnya dua bentuk produk non-SaaS yang berbeda.');
  return plan;
}

async function retrieve(url: string, signal: AbortSignal, transport: typeof fetch) {
  signal.throwIfAborted();const parsed=new URL(url),host=parsed.hostname;const pauseUntil=clientFor(transport).pauses;
  if (!hosts.has(host) || parsed.protocol!=='https:' || parsed.port || parsed.username || parsed.password) throw Error('Sumber di luar daftar izin.');
  if ((pauseUntil.get(host) ?? 0) > Date.now()) throw Error(`${host}: menunggu batas permintaan.`);
  const response = await transport(url, { redirect: 'error', credentials:'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]), headers: { 'User-Agent': agent } });
  if (response.status === 429 || (response.status === 403 && (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')))) {
    const retry = response.headers.get('retry-after');
    const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
    const when = retry ? (/^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry)) : reset;
    pauseUntil.set(host, Math.max(Date.now() + 60000, when || 0));
    await response.body?.cancel(); throw Error(`${host}: batas permintaan tercapai.`);
  }
  if (!response.ok || !response.body) {
    if([401,403].includes(response.status))pauseUntil.set(host,Date.now()+10*60000);
    await response.body?.cancel(); throw Error(`${host}: HTTP ${response.status}.`);
  }
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const result = await reader.read(); if (result.done) break;
    size += result.value.length;
    if (size > 900000) { await reader.cancel(); throw Error(`${host}: respons terlalu besar.`); }
    chunks.push(result.value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const githubIssue=z.object({number:z.number().int().positive(),html_url:z.string(),title:z.string(),body:z.string().nullish(),created_at:z.string(),pull_request:z.unknown().optional(),user:z.object({type:z.string().optional()}).nullish()});
const question=z.object({question_id:z.number().int().positive(),title:z.string(),body:z.string(),creation_date:z.number().int().positive(),owner:z.object({display_name:z.string().optional()}).optional(),content_license:z.string().optional()});
const story=z.object({objectID:z.string().regex(/^\d+$/),title:z.string(),story_text:z.string().nullish(),url:z.string().nullish(),created_at:z.string().optional()});
export type ResearchResult = {evidence:Evidence[];notes:string[];unavailable?:boolean};
export async function collectEvidence(input:string|SearchTarget[], signal:AbortSignal, transport:typeof fetch=fetch, discover?:DiscoverForums):Promise<ResearchResult> {
  const fetched=new Date().toISOString(),state=clientFor(transport);const notes:string[]=[];const evidence=new Map<string,Evidence>();const titles=new Set<string>();
  const get=(url:string)=>retrieve(url,signal,transport);
  const targets:SearchTarget[]=typeof input==='string'?[{query:searchTerms(input).join(' '),community:'stackoverflow'}]:input;
  if(!targets.length || targets.length>3 || targets.some(target=>!target.query.trim() || !Object.hasOwn(communities,target.community)))throw Error('Pencarian memerlukan rencana PM yang valid.');
  const queries=targets.map(target=>target.query);const responding=new Set<string>(), tried=new Set<string>();
  const stoppedForums=new Set<ForumSource>();let stopDiscovery=false;
  function remember(records:Evidence[]) {
    for(const item of records){const prior=evidence.get(item.id);if(prior){prior.queries=[...new Set([...(prior.queries??[]),...(item.queries??[])])];prior.searchPhrases=[...new Set([...(prior.searchPhrases??[]),...(item.searchPhrases??[])])];continue;}
      const key=keyOf(item.title);if(!key || titles.has(key))continue;titles.add(key);evidence.set(item.id,{...item});}
  }
  async function cached(key:string,lookup:()=>Promise<Evidence[]>) {
    signal.throwIfAborted();const previous=state.cache.get(key);if(previous && previous.until>Date.now())return previous.records;
    const records=await lookup();signal.throwIfAborted();if(state.cache.size>=48)state.cache.delete(state.cache.keys().next().value!);
    state.cache.set(key,{records,until:Date.now()+10*60000});return records;
  }
  async function issues(query:string):Promise<Evidence[]> {
    const url=endpoint('https://api.github.com/search/issues',{q:`is:issue is:public ${query} in:title`,per_page:'8'});
    const data=z.object({items:z.array(z.unknown())}).parse(JSON.parse(await get(url)));const result:Evidence[]=[];
    for(const record of data.items){const parsed=githubIssue.safeParse(record);if(!parsed.success)continue;const item=parsed.data;
      const match=/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)$/i.exec(item.html_url);
      if(!match || Number(match[2])!==item.number || item.pull_request!=null || item.user?.type==='Bot')continue;
      const raw=item.body??'';const excerpt=plain(raw.replace(/```[\s\S]*?```|<!--[\s\S]*?-->/g,' '),650);
      if(!excerpt)continue;result.push({id:`gh:${match[1]}:${item.number}`,source:'GitHub Issues',url:item.html_url,title:text(item.title,180),excerpt,fetched,published:item.created_at,queries:[query],references:reportLinks(raw)});
    }return result;
  }
  async function questions(query:string,community:Community):Promise<Evidence[]> {
    const site=communities[community];
    const url=endpoint('https://api.stackexchange.com/2.3/search/advanced',{site:community,q:query,sort:'relevance',order:'desc',filter:'withbody',pagesize:'8'});
    const data=z.object({items:z.array(z.unknown()),backoff:z.number().nonnegative().optional(),quota_remaining:z.number().optional()}).parse(JSON.parse(await get(url)));
    if(data.backoff || data.quota_remaining===0){const reset=new Date();reset.setUTCHours(24,0,0,0);state.pauses.set('api.stackexchange.com',Math.max(Date.now()+(data.backoff??0)*1000,data.quota_remaining===0?reset.getTime():0));}
    const result:Evidence[]=[];for(const record of data.items){const parsed=question.safeParse(record);if(!parsed.success)continue;const item=parsed.data;const excerpt=plain(item.body,650);if(!excerpt)continue;
      result.push({id:`${community==='stackoverflow'?'so':community}:${item.question_id}`,source:site.name,url:`https://${site.host}/questions/${item.question_id}`,title:plain(item.title,180),excerpt,fetched,published:new Date(item.creation_date*1000).toISOString(),queries:[query],references:reportLinks(item.body),attribution:item.owner?.display_name?plain(item.owner.display_name,90):undefined,license:item.content_license});
    }return result;
  }
  async function hackerNews(query:string):Promise<Evidence[]> {
    const url=endpoint('https://hn.algolia.com/api/v1/search',{query,tags:'ask_hn',hitsPerPage:'8',attributesToRetrieve:'objectID,title,url,story_text,created_at'});
    const data=z.object({hits:z.array(z.unknown())}).parse(JSON.parse(await get(url)));const result:Evidence[]=[];
    for(const record of data.hits){const parsed=story.safeParse(record);if(!parsed.success)continue;const item=parsed.data;const raw=item.story_text??'';const excerpt=plain(raw,650);if(!excerpt)continue;
      result.push({id:`hn:${item.objectID}`,source:'Ask HN',url:`https://news.ycombinator.com/item?id=${item.objectID}`,title:plain(item.title,180),excerpt,fetched,published:item.created_at,queries:[query],references:reportLinks(`${item.url??''} ${raw}`)});
    }return result;
  }
  async function changelog(): Promise<Evidence[]> {
    const url = 'https://github.blog/changelog/'; const rules = await get('https://github.blog/robots.txt');
    const policy=robotsParser('https://github.blog/robots.txt',rules);
    if (policy.isAllowed(url,agent)!==true) throw Error('pengambilan tidak diizinkan robots.txt.');
    const page=load(await get(url));const links=new Map<string,{title:string;queries:string[]}>();
    page('a[href*="/changelog/20"]').each((_, element) => {
      const anchor=page(element);const href=anchor.attr('href');if(!href || !URL.canParse(href,url))return;const link=new URL(href,url);
      const title = text(anchor.text() || anchor.attr('aria-label') || '', 180);
      const matched=queries.filter(query=>relevance(query,title,'')>0);const articleUrl=link.origin+link.pathname;
      if(link.origin==='https://github.blog' && /^\/changelog\/\d{4}-/.test(link.pathname) && matched.length && policy.isAllowed(articleUrl,agent)===true)links.set(articleUrl,{title,queries:matched});
    });
    const result:Evidence[]=[];for(const [articleUrl,entry] of [...links].slice(0,2)){const article=load(await get(articleUrl));const excerpt=text(article('article p, main p').first().text(),650);if(excerpt)result.push({id:`log:${new URL(articleUrl).pathname}`,source:'Changelog',url:articleUrl, ...entry,excerpt,fetched});}return result;
  }
  function rankedScore(primary:string,phrase:string,item:Evidence){
    if(primary!==phrase && !searchTerms(primary).some(word=>relevance(word,item.title,item.excerpt)>0))return 0;
    return relevance(phrase,item.title,item.excerpt);
  }
  const paired=(query:string)=>{
    const items=[...evidence.values()].filter(item=>item.queries?.includes(query));
    return items.some((item,index)=>items.slice(index+1).some(other=>independentReports(item,other)));
  };
  async function search({query,community}:SearchTarget,phrase:string,broaden=false){
    tried.add(phrase);
    const native=[['GitHub Issues',issues],[communities[community].name,(value:string)=>questions(value,community)],['Ask HN',hackerNews]] as const;
    const adapters=broaden?native.slice(1):native;
    const batches=await Promise.allSettled(adapters.map(([name,lookup])=>cached(`${name}:${phrase}`,()=>lookup(phrase))));signal.throwIfAborted();
    for(const [index,batch] of batches.entries()){
      if(batch.status==='rejected'){notes.push(`${adapters[index][0]} (${phrase}): ${text(batch.reason instanceof z.ZodError?'format respons tidak dikenali.':String(batch.reason?.message??'tidak tersedia.'),160)}`);continue;}
      responding.add(sourcePlatform(adapters[index][0]));const ranked=batch.value.map(item=>({item,score:rankedScore(query,phrase,item)})).filter(hit=>hit.score>0).sort((left,right)=>right.score-left.score);
      remember(ranked.slice(0,4).map(({item})=>({...item,queries:[query],searchPhrases:[phrase]})));
    }
  }
  async function forums(query:string,phrase:string){
    if(!discover || stopDiscovery)return;
    const spare:ForumLink[]=[];let found=0,reads=0,accepted=0;
    async function verify(link:ForumLink){
      reads++;
      try{
        const records=await cached(link.url,async()=>{
          const report=await readForumReport(link,get);if(!report)return [];
          const excerpt=plain(report.body.replace(/```[\s\S]*?```|^\s*>.*$/gm,' '),650);
          if(!excerpt || (excerpt.length<20 && excerpt.split(/\s+/).length<3))return [];
          return [{id:`${link.source.toLowerCase()}:${link.id}`,source:link.source,url:link.url,title:plain(report.title,180),excerpt,fetched,published:report.published,references:reportLinks(report.body)}];
        });
        if(records.length)responding.add(link.source);
        for(const item of records){
          if(rankedScore(query,query,item)>0 || rankedScore(query,phrase,item)>0){
            remember([{...item,queries:[query],searchPhrases:[phrase]}]);accepted++;
          }
        }
      }catch(error){
        signal.throwIfAborted();
        const why=error instanceof z.ZodError || error instanceof SyntaxError?'format respons tidak dikenali.':text(error instanceof Error?error.message:'tidak tersedia.',160);
        notes.push(`${link.source}: ${why}`);
        if(!why.includes('HTTP 404.'))stoppedForums.add(link.source);
      }
    }
    // Reserve a discovery slot for each origin: one busy forum must not occupy the entire result list.
    for(const source of ['Reddit','V2EX'] as const){
      if(paired(query))break;
      const host=source==='Reddit'?'www.reddit.com':'www.v2ex.com',key=`${source}:${phrase}`;
      if(stoppedForums.has(source))continue;
      if((state.pauses.get(host)??0)>Date.now()){notes.push(`${source}: akses publik sedang dibatasi.`);stoppedForums.add(source);continue;}
      let links:ForumLink[];
      try{
        const prev=state.discovery.get(key);
        if(prev && prev.until>Date.now())links=prev.links;
        else{
          if((state.pauses.get('agent-reach')??0)>Date.now())throw new ReachFailure('RATE_LIMITED');
          const urls=await discover(phrase,source,signal);signal.throwIfAborted();
          const unique=new Map<string,ForumLink>();
          for(const url of urls.slice(0,3)){const link=forumLink(url);if(link?.source===source)unique.set(link.url,link);}
          links=[...unique.values()];
          if(state.discovery.size>=48)state.discovery.delete(state.discovery.keys().next().value!);
          state.discovery.set(key,{links,until:Date.now()+600000});
        }
      }catch(error){
        signal.throwIfAborted();stopDiscovery=true;
        if(error instanceof ReachFailure && error.code==='RATE_LIMITED' && (state.pauses.get('agent-reach')??0)<=Date.now())state.pauses.set('agent-reach',Date.now()+Math.max(600,error.retryAfterSeconds)*1000);
        notes.push(error instanceof ReachFailure?error.message:'Agent-Reach: pencarian publik gagal.');break;
      }
      found+=links.length;
      if(links.length){await verify(links[0]);spare.push(...links.slice(1));}
    }
    for(const link of spare){
      if(reads>=2 || paired(query) || stopDiscovery)break;
      if(!stoppedForums.has(link.source))await verify(link);
    }
    notes.push(`Agent-Reach (${phrase}): ${found} tautan forum unik; ${accepted} hasil relevan dengan isi asli. Cuplikan mesin pencari tidak dihitung.`);
  }
  for(const target of targets){
    const q=target.query;await search(target,q);if(paired(q))continue;
    const words=q.split(' ');const alt=target.symptomQuery || (words.length>2?words.slice(0,2).join(' '):q);
    if(alt!==q)await search(target,alt,true);
    if(!paired(q))await forums(q,alt);
  }
  try{remember(await cached(`Changelog:${queries.join('|')}`,changelog));}catch(error){signal.throwIfAborted();notes.push(`Changelog: ${text(String(error instanceof Error?error.message:error),160)}`);}
  signal.throwIfAborted();notes.push(`Kata kunci yang ditelusuri: ${[...tried].join('; ')}.`);
  return {evidence:[...evidence.values()],notes,unavailable:responding.size<2};
}

export function evidencePackets(evidence: Evidence[], originalTopic: string) {
  const groups = new Map<string,Evidence[]>();
  for (const item of evidence) for (const query of item.queries?.length ? item.queries : [originalTopic]) {
    const group=groups.get(query)??[]; group.push(item); groups.set(query,group);
  }
  return [...groups].flatMap(([query,items])=>{
    const reports=items.filter(item=>items.some(other=>independentReports(item,other)));
    return reports.length ? [{query,reports,context:items.filter(item=>item.source==='Changelog')}] : [];
  });
}
const field = z.string().trim().min(2).max(1600);
export const proposals = z.object({ reason: z.string().trim().max(600).optional(), ideas: z.array(z.object({ title: field.max(120), format:formatSchema.optional(), audience: field, problem: field, feature: field, alternative: field, risk: field, pairId:z.string().trim().max(20).optional(), evidenceIds:z.array(z.string().max(300)).min(2).max(8).optional() }).refine(idea=>Boolean(idea.pairId || idea.evidenceIds),'Referensi diperlukan')).max(3) });

export function citationDesk(current:Evidence[],focus:string,tracks:ResearchTrack[]=[]){
  const aliases=new Map(current.map((item,index)=>[item.id,`E${index+1}`]));const originals=new Map([...aliases].map(([id,alias])=>[alias,id]));
  const pairs=new Map<string,{ids:string[];format?:ProductFormat}>();
  const cite=(item:Evidence)=>({id:aliases.get(item.id),platform:item.source,title:item.title,excerpt:item.excerpt,published:item.published,url:item.url,references:item.references});
  const groups=evidencePackets(current,focus).map(group=>{
    const track=tracks.find(item=>item.query===group.query)??(tracks.length===1?tracks[0]:undefined);
    const omit=new Set([...filler,...keyOf(`${group.query} ${track?.symptomQuery??''}`).split(' '),'that','this','there','their','when','which','have','from','using','some','after','would','does']);
    const words=(value:string)=>new Set(keyOf(value).split(' ').filter(term=>term.length>=3&&!omit.has(term)).map(stem));
    const rank=(left:Evidence,right:Evidence)=>{const first=words(`${left.title} ${left.excerpt}`),second=words(`${right.title} ${right.excerpt}`);return [...first].filter(term=>second.has(term)).length/Math.sqrt(Math.max(1,first.size*second.size));};
    const ranked=group.reports.flatMap((left,index)=>group.reports.slice(index+1).filter(right=>independentReports(left,right)).map(right=>({left,right,score:rank(left,right)}))).sort((a,b)=>b.score-a.score);
    const lanes=new Map<string,typeof ranked>();const options=[];
    for(const pair of ranked){const lane=[sourcePlatform(pair.left.source),sourcePlatform(pair.right.source)].sort().join('|');
      const entries=lanes.get(lane)??[];if(entries.length<5)entries.push(pair);lanes.set(lane,entries);}
    for(let i=0;i<5;i++)for(const lane of lanes.values()){
      if(!lane[i] || options.length>=12)continue;
      const {left,right}=lane[i],id=`P${pairs.size+1}`;
      pairs.set(id,{ids:[left.id,right.id],format:track?.format});options.push({pairId:id,refs:[aliases.get(left.id),aliases.get(right.id)]});
    }
    return {query:group.query,track,reports:group.reports.map(cite),context:group.context.map(cite),options};
  });
  function resolve(idea:z.infer<typeof proposals>['ideas'][number]):Idea|null{
    const {pairId,evidenceIds,...content}=idea;
    const selected=pairId?pairs.get(pairId.toUpperCase()):undefined;if(pairId&&!selected)return null;
    const supplied=evidenceIds?.map(value=>originals.get(value.trim().toUpperCase())??value.trim());
    if(selected&&supplied&&!selected.ids.every(id=>supplied.includes(id)))return null;
    const result={...content,format:content.format??selected?.format,evidenceIds:[...new Set(supplied??selected?.ids??[])]};
    return hasEvidence(result,current)?result:null;
  }
  return {groups,resolve};
}