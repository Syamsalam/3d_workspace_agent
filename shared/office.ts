export const roles = [
  { id: 'pm', name: 'Product Manager', short: 'Product', person: 'Ari', color: '#cf6043', duty: 'Menentukan arah pencarian peluang, meneliti masalah pengguna, dan mengusulkan produk serta fitur berdasarkan bukti.' },
  { id: 'delivery', name: 'Delivery Lead', short: 'Delivery', person: 'Nara', color: '#487ca0', duty: 'Analisis bisnis, backlog, dependensi, dan ritme sprint.' },
  { id: 'design', name: 'Product Designer', short: 'Design', person: 'Mika', color: '#986bad', duty: 'Riset UX, alur pengguna, wireframe, dan spesifikasi UI.' },
  { id: 'fullstack', name: 'Full-stack Developer', short: 'Full-stack', person: 'Bima', color: '#387d75', duty: 'Implementasi frontend, API, dan penyimpanan data.' },
  { id: 'mobile', name: 'Mobile Developer', short: 'Mobile', person: 'Sora', color: '#b87c34', duty: 'Interaksi sentuh, kompatibilitas perangkat, dan implementasi seluler.' },
  { id: 'qa', name: 'Quality Assurance', short: 'QA', person: 'Tara', color: '#718546', duty: 'Kasus uji, regresi, dan bukti pengujian pada revisi aktual.' },
  { id: 'devops', name: 'DevOps Engineer', short: 'DevOps', person: 'Raka', color: '#59719e', duty: 'Build yang dapat diulang, kesiapan rilis, dan penyiapan PR.' },
  { id: 'rd', name: 'R&D / Data Scientist', short: 'R&D', person: 'Luna', color: '#a65f78', duty: 'Eksperimen kelayakan, baseline, dan metrik yang dapat diperiksa.' },
] as const;

export type RoleId = typeof roles[number]['id'];
export const assignPmLabel='Tugaskan PM melakukan pencarian';
export const productFormats={pwa:'Aplikasi web/mobile offline',desktop:'Aplikasi desktop lokal',internal:'Alat operasional internal',extension:'Ekstensi atau plugin','cli-sdk':'CLI, SDK, atau pustaka',data:'Alat pengolahan dan analitik data',learning:'Produk belajar interaktif',saas:'SaaS'} as const;
export type ProductFormat=keyof typeof productFormats;
export const communities={stackoverflow:{name:'Stack Overflow',host:'stackoverflow.com'},superuser:{name:'Super User',host:'superuser.com'},webapps:{name:'Web Applications',host:'webapps.stackexchange.com'},gis:{name:'GIS Stack Exchange',host:'gis.stackexchange.com'},datascience:{name:'Data Science Stack Exchange',host:'datascience.stackexchange.com'}} as const;
export type Community=keyof typeof communities;
export type SearchTarget= {query:string;community:Community;symptomQuery?:string};
export type ResearchTrack=SearchTarget & {format:ProductFormat;audience:string;question:string};
export type ResearchPlan={title:string;tracks:ResearchTrack[]};
export type ForumSource = 'Reddit' | 'V2EX';
export type ForumLink = {source:ForumSource; id:string; url:string};
export type Evidence = { id: string; source: 'Ask HN' | 'GitHub Issues' | 'Changelog' | ForumSource | typeof communities[Community]['name']; url: string; title: string; excerpt: string; fetched: string; published?: string; queries?: string[]; searchPhrases?:string[]; references?: string[]; attribution?: string; license?: string };
export type Idea = { title: string; audience: string; problem: string; feature: string; alternative: string; risk: string; evidenceIds: string[]; format?:ProductFormat };
export type Candidate = Idea & { id: string; status: 'pending' | 'rejected' | 'rework' | 'approved' };
export type Target = { kind: 'new' | 'existing'; repo: string; base: string };
export type Review = { revision: string; base: string; branch: string; diff: string; qaRevision: string; passed: boolean; report: string };
export type LogEntry = { id: string; time: string; role: RoleId; message: string };
export type Stage = 'plan' | 'collect' | 'ideas' | 'prepare' | 'delivery' | 'design' | 'rd' | 'fullstack' | 'mobile' | 'qa' | 'devops' | 'publish';
export type Run = {
  id: string; topic: string; status: 'running' | 'decision' | 'closed' | 'blocked' | 'cancelled' | 'review' | 'published';
  stage: Stage; created: string; evidence: Evidence[]; candidates: Candidate[]; logs: LogEntry[];
  artifacts: Partial<Record<RoleId, string>>; notes: string[]; attempts: number; repairs: number;
  research?: { evidenceIds: string[]; focus?: string; summary?: string; plan?:ResearchPlan; intent?:'deepen'|'rework'; previousQueries?:string[]; revisitId?:string };
  candidateId?: string; target?: Target; review?: Review; qaPrepared?: boolean; approvedRevision?: string; pr?: string; error?: string;
};
export type Snapshot = { run: Run | null; history: { id: string; topic: string; status: Run['status']; created: string }[] };
export const stageRole: Record<Stage, RoleId> = { plan:'pm', collect: 'pm', ideas: 'pm', prepare: 'devops', delivery: 'delivery', design: 'design', rd: 'rd', fullstack: 'fullstack', mobile: 'mobile', qa: 'qa', devops: 'devops', publish: 'devops' };
export const questionSite=(source:Evidence['source'])=>Object.values(communities).find(site=>site.name===source);
export const sourcePlatform=(source:Evidence['source'])=>questionSite(source)?'Stack Exchange':source;

export function forumLink(value:string):ForumLink|null {
  if(!URL.canParse(value))return null;
  const u=new URL(value);
  if(u.protocol!=='https:' || u.username || u.password || u.port)return null;
  if(['reddit.com','www.reddit.com','old.reddit.com','redd.it'].includes(u.hostname)){
    const match=u.hostname==='redd.it'?/^\/([a-z0-9]{2,12})\/?$/i.exec(u.pathname):
      /^\/(?:r\/[a-z0-9_]{2,21}\/)?comments\/([a-z0-9]{2,12})(?:\/|$)/i.exec(u.pathname);
    if(match){const id=match[1].toLowerCase();return {source:'Reddit',id,url:`https://www.reddit.com/comments/${id}/`};}
  }
  if(['v2ex.com','www.v2ex.com'].includes(u.hostname)){
    const match=/^\/t\/([1-9]\d{0,11})\/?$/.exec(u.pathname);
    if(match)return {source:'V2EX',id:match[1],url:`https://www.v2ex.com/t/${match[1]}`};
  }
  return null;
}

function reportKey(value: string) {
  if (!URL.canParse(value)) return '';
  const url = new URL(value); if (!['https:','http:'].includes(url.protocol)) return '';
  if(url.protocol==='http:')url.protocol='https:';
  const forum=forumLink(url.href);if(forum)return `${forum.source}:${forum.id}`;
  if (Object.values(communities).some(site=>site.host===url.hostname)) {
    const id = /^\/(?:questions|q)\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1]; if (id) return `${url.hostname}:${id}`;
  }
  if (url.hostname === 'news.ycombinator.com' && url.pathname === '/item') return `hn:${url.searchParams.get('id')}`;
  return `${url.hostname}${url.pathname.replace(/\/$/,'')}`.toLowerCase();
}
const titleKey = (title: string) => title.replace(/^ask hn:\s*/i,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function independentReports(left: Evidence, right: Evidence) {
  if (left.id===right.id || sourcePlatform(left.source)===sourcePlatform(right.source) || left.source==='Changelog' || right.source==='Changelog' || titleKey(left.title)===titleKey(right.title)) return false;
  if ((left.queries?.length || right.queries?.length) && !left.queries?.some(query=>right.queries?.includes(query))) return false;
  const bodies=[titleKey(left.excerpt),titleKey(right.excerpt)].sort((a,b)=>a.length-b.length);
  if(bodies[0].length>=90 && bodies[0].split(' ').length>=12 && bodies[1].includes(bodies[0]))return false;
  const leftKey=reportKey(left.url), rightKey=reportKey(right.url); if (!leftKey || !rightKey || leftKey===rightKey) return false;
  const originals = new Set([leftKey,...(left.references??[]).map(reportKey)].filter(Boolean));
  return ![rightKey,...(right.references??[]).map(reportKey)].some(key=>originals.has(key));
}
export function hasEvidence(idea: Idea, evidence: Evidence[]) {
  const requested=new Set(idea.evidenceIds), found=evidence.filter(item=>requested.has(item.id));
  const tagged=found.find(item=>item.queries?.length);
  if(tagged && !tagged.queries!.some(query=>found.every(item=>item.queries?.includes(query))))return false;
  return new Set(found.map(item=>item.id)).size===requested.size && found.some((left,index)=>found.slice(index+1).some(right=>independentReports(left,right)));
}

export function canPublish(run: Pick<Run, 'status' | 'target' | 'review'>, revision: string) {
  return Boolean(run.status === 'review' && run.target && run.review?.passed && revision && run.review.revision === revision && run.review.qaRevision === revision);
}