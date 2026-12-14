import assert from 'node:assert/strict';
import test from 'node:test';
import { citationDesk, collectEvidence, evidencePackets } from '../server/research.ts';
import { ReachFailure } from '../server/agent-reach.ts';
import { sourcePlatform, type Evidence, type SearchTarget } from '../shared/office.ts';

test('the requested pain point is searched in public GitHub issues and Stack Overflow questions', async () => {
  const urls: URL[] = [];
  const transport: typeof fetch = async input => {
    const url = new URL(String(input)); urls.push(url);
    if (url.pathname === '/search/issues') return Response.json({ items: [{ number: 31, title: 'Playwright retries hide flaky tests in CI', body: 'We rerun failing tests manually because retries hide flaky Playwright tests.', html_url: 'https://github.com/example/browser-ci/issues/31', repository_url: 'https://api.github.com/repos/example/browser-ci', created_at: '2026-04-04T00:00:00Z' }] });
    if (url.pathname.endsWith('/search/advanced')) return Response.json({ items: [{ question_id: 404, link: 'https://stackoverflow.com/questions/404/tracking-retries', title: 'How to track flaky Playwright tests?', body: '<p>Our build passes on retry and the test report loses the first failure.</p>', creation_date: 1775500000 }], has_more: false, quota_remaining: 250 });
    if (url.pathname.endsWith('robots.txt')) return new Response('User-agent: *\nDisallow: /');
    return Response.json(url.hostname === 'hn.algolia.com' ? { hits: [] } : []);
  };
  const { evidence } = await collectEvidence('Playwright flaky tests', new AbortController().signal, transport);
  for (const host of ['api.github.com','api.stackexchange.com']) {
    assert.ok(urls.some(url => url.hostname === host && /playwright/i.test(url.searchParams.toString()) && /flaky/i.test(url.searchParams.toString())), `topic was not sent to ${host}`);
  }
  assert.ok(evidence.some(item => item.source === 'GitHub Issues' && item.url.endsWith('/issues/31')));
  assert.ok(evidence.some(item => item.source === 'Stack Overflow' && item.excerpt.includes('first failure')));
});

test('collects actual source text, respects robots, excludes PRs and cross-posts', async () => {
  const urls: string[] = [];
  const transport: typeof fetch = async input => {
    const url = String(input); urls.push(url);
    if (url.endsWith('robots.txt')) return new Response('User-agent: *\nDisallow: /changelog/');
    if (url.includes('hn.algolia.com')) return Response.json({hits:[{objectID:'42',title:'Ask HN: Why is my build slow?',story_text:'<p>Build latency</p>'},{objectID:'43',title:'Ask HN: Slow build after configuration changes',story_text:'Same GitHub issue.'}]});
    if (url.includes('api.stackexchange.com')) return Response.json({items:[]});
    return Response.json({items:[{number:12,html_url:'https://github.com/example/demo/issues/12',title:'Slow build after configuration changes',body:'Rebuild delays',created_at:'2026-01-01'},{number:13,html_url:'https://github.com/example/demo/pull/13',title:'Fix slow build',body:'This is a PR',created_at:'',pull_request:{}}]});
  };
  const result = await collectEvidence('slow build',new AbortController().signal, transport);
  assert.equal(result.evidence.length, 2);
  assert.equal(result.evidence.find(item=>item.id==='hn:42')?.excerpt, 'Build latency');
  assert.ok(result.notes.some(note => note.includes('robots')));
  assert.ok(!urls.includes('https://github.blog/changelog/'));
});

test('permitted changelog HTML produces a dated source and removes duplicate article links', async () => {
  const transport: typeof fetch = async input => {
    const url=String(input);if(url.endsWith('robots.txt'))return new Response('User-agent: *\nAllow: /');
    if(url.endsWith('/changelog/'))return new Response('<a href="/changelog/2026-01-02-change/">Migration release</a><a href="/changelog/2026-01-02-change/">Migration release</a>');
    if(url.includes('github.blog/changelog/2026-01-02-change'))return new Response('<article><p>Release tooling now handles migration notes.</p></article>');
    return Response.json(url.includes('hn.algolia.com')?{hits:[]}:{items:[]});
  };
  const {evidence}=await collectEvidence('migration release',new AbortController().signal,transport);assert.equal(evidence.length,1);assert.equal(evidence[0].source,'Changelog');assert.ok(Date.parse(evidence[0].fetched));assert.match(evidence[0].excerpt,/migration notes/);
});

test('rate limited sources are not retried until the window expires', async () => {
  let requests = 0;
  const transport = async () => { requests++; return new Response('', { status: 429, headers: { 'retry-after': '60' } }); };
  const first = await collectEvidence('slow build',new AbortController().signal, transport); const previous = requests;
  const second = await collectEvidence('slow build',new AbortController().signal, transport);
  assert.equal(requests, previous); assert.equal(first.evidence.length, 0); assert.ok(second.notes.length);
});

test('a successful Stack Exchange response with backoff is used and does not trigger another request during expansion',async()=>{
  const calls:string[]=[];
  const transport:typeof fetch=async input=>{
    const url=new URL(String(input));calls.push(url.href);
    if(url.hostname==='api.stackexchange.com')return Response.json({backoff:120,items:[{question_id:55,title:'Playwright trace missing',body:'<p>Where is the trace from a failed run?</p>',creation_date:1700000000,owner:{display_name:'QA author'},content_license:'CC BY-SA 4.0'}]});
    if(url.pathname==='/robots.txt')return new Response('User-agent: *\nDisallow: /');
    return Response.json(url.hostname==='hn.algolia.com'?{hits:[]}:{items:[]});
  };
  const result=await collectEvidence('playwright trace missing',new AbortController().signal,transport);
  assert.equal(calls.filter(raw=>new URL(raw).hostname==='api.stackexchange.com').length,1);
  assert.ok(calls.some(raw=>new URL(raw).searchParams.get('query')==='playwright trace'));
  assert.equal(result.evidence[0].attribution,'QA author');assert.equal(result.evidence[0].license,'CC BY-SA 4.0');
  assert.ok(result.notes.some(note=>note.includes('menunggu batas permintaan')));
});

test('a broadly matching search result is not retained when the actual public text is off-topic',async()=>{
  const transport:typeof fetch=async input=>{
    const url=new URL(String(input));if(url.pathname==='/robots.txt')return new Response('User-agent: *\nDisallow: /');
    if(url.hostname==='api.stackexchange.com')return Response.json({items:[{question_id:42,title:'Database permissions',body:'How do I add an account?',creation_date:1700000000}]});
    return Response.json(url.hostname==='hn.algolia.com'?{hits:[]}:{items:[]});
  };
  const result=await collectEvidence('Playwright flaky tests',new AbortController().signal,transport);assert.deepEqual(result.evidence,[]);assert.equal(result.unavailable,false);
});

const track:SearchTarget={query:'playwright flaky retries',symptomQuery:'playwright intermittent failures',community:'stackoverflow'};
const issue={number:31,title:'Playwright flaky retries lose the first trace',body:'Our CI run hides the screenshot after a Playwright retry.',html_url:'https://github.com/example/browser-ci/issues/31',created_at:'2026-03-01'};
function primary(lookup:(url:URL)=>Response|undefined):typeof fetch{
  return async input=>{
    const url=new URL(String(input)),custom=lookup(url);if(custom)return custom;
    if(url.hostname==='github.blog')return new Response('User-agent: *\nDisallow: /');
    if(url.hostname==='api.github.com')return Response.json({items:url.searchParams.get('q')?.includes(track.query)?[issue]:[]});
    if(url.hostname==='hn.algolia.com')return Response.json({hits:[]});
    if(url.hostname==='api.stackexchange.com')return Response.json({items:[]});
    throw Error(`Sumber tidak diharapkan: ${url.hostname}`);
  };
}
test('a symptom phrase recovers a cross-platform pair missed by the technical query, without mixing tracks or calling Reach',async()=>{
  const other:SearchTarget={query:'offline field mapping',community:'gis'};
  const transport=primary(url=>{
    if(url.searchParams.get('q')===track.symptomQuery)return Response.json({items:[{question_id:55,title:'Playwright intermittent failures in CI',body:'I lose the first screenshot when CI passes on the next attempt.',creation_date:1775500000}]});
    if(url.searchParams.get('q')?.includes(other.query)&&url.hostname==='api.github.com')return Response.json({items:[{...issue,number:4,html_url:'https://github.com/example/maps/issues/4',title:'Offline field mapping drops markers'}]});
    if(url.searchParams.get('query')===other.query)return Response.json({hits:[{objectID:'88',title:'Ask HN: Offline field mapping on a tablet?',story_text:'We lose the map pins when the connection drops.'}]});
  });
  const signal=new AbortController().signal;
  const before=await collectEvidence([{query:track.query,community:track.community},other],signal,transport);
  assert.deepEqual(evidencePackets(before.evidence,'').map(p=>p.query),[other.query]);
  let discoveries=0;
  const after=await collectEvidence([track,other],signal,transport,async()=>{discoveries++;return [];});
  const packets=evidencePackets(after.evidence,'');
  assert.deepEqual(packets.map(p=>[p.query,p.reports.length]),[[track.query,2],[other.query,2]]);
  const quote=after.evidence.find(e=>e.id==='so:55');assert.deepEqual(quote?.queries,[track.query]);assert.deepEqual(quote?.searchPhrases,[track.symptomQuery]);
  assert.equal(discoveries,0);
});

test('Reach diversifies two bounded origin reads, ignores other domains and URL aliases, and caches verified posts',async()=>{
  const origins:string[]=[];let discoveries=0;
  const transport=primary(url=>{
    if(url.hostname==='api.github.com')return Response.json({items:[]});
    if(url.hostname==='www.reddit.com'){origins.push(url.href);return Response.json([{data:{children:[{kind:'t3',data:{
      id:'abc12',is_self:true,title:'Playwright intermittent failures on our runners',selftext:'Our screenshot disappears after the test runner retries an intermittent failure.',
      permalink:'/r/devops/comments/abc12/example/',created_utc:1775500000,subreddit_type:'public'}}]}},{}]);}
    if(url.hostname==='www.v2ex.com'){origins.push(url.href);return Response.json([{id:783,title:'CI intermittent failures with Playwright',content:'We cannot inspect the original browser trace when the next CI attempt passes.',created:1775500000,url:'https://v2ex.com/t/783#reply2'}]);}
  });
  const discover=async(phrase:string,source:'Reddit'|'V2EX')=>{discoveries++;assert.equal(phrase,track.symptomQuery);return source==='Reddit'?[
    'https://www.reddit.com.example.org/r/test/comments/spoof','https://redd.it/abc12','https://www.reddit.com/r/devops/comments/abc12/example/']:
    ['https://www.reddit.com/r/devops/comments/other/','https://v2ex.com/t/783#reply2','https://127.0.0.1/secret'];};
  for(let i=0;i<2;i++){
    const result=await collectEvidence([track],new AbortController().signal,transport,discover);
    assert.deepEqual(result.evidence.map(e=>e.source),['Reddit','V2EX']);
    assert.match(result.evidence[0].excerpt,/screenshot disappears/);assert.deepEqual(result.evidence[1].queries,[track.query]);
    assert.equal(citationDesk(result.evidence,'').groups[0].options.length,1);
  }
  assert.equal(discoveries,2);assert.deepEqual(origins,['https://www.reddit.com/comments/abc12.json?raw_json=1&limit=0','https://www.v2ex.com/api/topics/show.json?id=783']);
});

test('no search snippet, crosspost, or mismatched topic can become evidence; a discovery limit stops the run and its immediate retry',async()=>{
  const transport=primary(url=>{
    if(url.hostname==='www.reddit.com')return Response.json([{data:{children:[{kind:'t3',data:{id:'xyz',is_self:true,title:'Playwright intermittent failures',selftext:'This is a repost, not a second user report.',permalink:'/r/example/comments/xyz/',created_utc:1775500000,crosspost_parent:'t3_orig'}}]}},{}]);
    if(url.hostname==='www.v2ex.com')return Response.json([{id:999,title:'Playwright intermittent failures',content:'Not the requested topic.',url:'https://v2ex.com/t/999',created:1775500000}]);
  });
  const signal=new AbortController().signal;
  const result=await collectEvidence([track],signal,transport,async()=>['https://redd.it/xyz','https://v2ex.com/t/123']);
  assert.deepEqual(result.evidence.map(i=>i.id),['gh:example/browser-ci:31']);assert.deepEqual(evidencePackets(result.evidence,''),[]);
  let count=0;const limit=async()=>{count++;throw new ReachFailure('RATE_LIMITED',3600);};
  const two:SearchTarget[]=[{query:'database locks',community:'datascience'},{query:'offline mapping',community:'gis'}];
  for(let i=0;i<2;i++){const stopped=await collectEvidence(two,signal,transport,limit);assert.ok(stopped.notes.some(s=>s.includes('batas permintaan')));}
  assert.equal(count,1);
});

test('a rate-limited Reddit origin cannot crowd out V2EX or be retried on the next search',async()=>{
  const discovered:string[]=[],reads:string[]=[];
  const transport=primary(url=>{
    if(url.hostname==='www.reddit.com'){reads.push('Reddit');return new Response('',{status:429,headers:{'retry-after':'3600'}});}
    if(url.hostname==='www.v2ex.com'){reads.push('V2EX');return Response.json([{id:735,title:'Playwright intermittent failures after retry',content:'Our first browser trace gets lost in CI.',url:'https://www.v2ex.com/t/735',created:1775500000}]);}
  });
  const signal=new AbortController().signal;
  for(let i=0;i<2;i++){
    const result=await collectEvidence([track],signal,transport,async(_query,source)=>{
      discovered.push(source);return source==='Reddit'?['https://redd.it/xyz','https://redd.it/xyz2']:['https://v2ex.com/t/735'];
    });
    assert.deepEqual(result.evidence.map(e=>e.source),['GitHub Issues','V2EX']);
    assert.equal(citationDesk(result.evidence,track.query).groups[0].options.length,1);
    assert.ok(result.notes.some(s=>s.includes('Reddit') && s.includes('batas')));
  }
  assert.deepEqual(reads,['Reddit','V2EX']);assert.deepEqual(discovered,['Reddit','V2EX']);
});

test('a cancelled discovery never fetches a forum post; top pair options rotate across real platforms',async()=>{
  const ac=new AbortController(),reason=Error('dibatalkan');let forumRequests=0;
  const transport=primary(url=>{if(['www.reddit.com','www.v2ex.com'].includes(url.hostname))forumRequests++;return undefined;});
  await assert.rejects(collectEvidence([track],ac.signal,transport,async()=>{ac.abort(reason);return ['https://v2ex.com/t/123'];}),reason);assert.equal(forumRequests,0);
  const evidence:Evidence[]=[];
  for(const [lane,source] of (['GitHub Issues','Ask HN','Reddit','V2EX'] as const).entries())for(let i=0;i<3;i++){
    evidence.push({id:`${lane}-${i}`,source,title:`Report ${lane}-${i}`,excerpt:'intermittent failures',url:`https://example.org/${lane}/${i}`,fetched:'',queries:[track.query]});
  }
  const group=citationDesk(evidence,'').groups[0];
  const platforms=new Map(group.reports.map(r=>[r.id,sourcePlatform(r.platform)]));
  const lanes=group.options.slice(0,6).map(o=>o.refs.map(ref=>platforms.get(ref)).sort().join('|'));
  assert.equal(new Set(lanes).size,6);assert.equal(group.options.length,12);
});