import assert from 'node:assert/strict';
import test from 'node:test';
import { canPublish, hasEvidence, roles, type Evidence, type Idea, type Review } from '../shared/office.ts';

const first: Evidence = { id: 'hn:1', source: 'Ask HN', title: 'Release notes are hard to track', url: 'https://news.ycombinator.com/item?id=1', excerpt: '', fetched: '' };
const second: Evidence = { ...first, id: 'gh:2', source: 'GitHub Issues', title: 'Missing migration summaries', url: 'https://github.com/example/demo/issues/2' };
const idea: Idea = { title: 'Release digest', audience: '', problem: '', feature: '', risk: '', alternative: '', evidenceIds: [first.id, second.id] };

test('eight distinct seats; two different evidence sources and no cross-post duplicates', () => {
  assert.equal(new Set(roles.map(role => role.id)).size, 8);
  assert.equal(hasEvidence(idea, [first, second]), true);
  assert.equal(hasEvidence(idea, [first, { ...second, title: first.title }]), false);
  assert.equal(hasEvidence(idea, [first, { ...second, source: first.source }]), false);
  assert.equal(hasEvidence({ ...idea, evidenceIds: [...idea.evidenceIds, 'invented'] }, [first, second]), false);
});

test('approval is for exactly one tested revision', () => {
  const review: Review = { revision: 'abc', qaRevision: 'abc', passed: true, base: 'main', branch: 'studio/feature', diff: '+ok', report: 'pass' };
  const run = { status: 'review' as const, target: { kind: 'existing' as const, repo: 'test/repo', base: 'main' }, review };
  assert.equal(canPublish(run, 'abc'), true);
  assert.equal(canPublish(run, 'def'), false);
  assert.equal(canPublish({ ...run, review: { ...review, passed: false } }, 'abc'), false);
  assert.equal(canPublish({ ...run, review: { ...review, qaRevision: 'old' } }, 'abc'), false);
});

test('one problem must have two independent first-hand sources, not a release or a linked copy',()=>{
  const github={...second,queries:['flaky tests']};const stack={...first,source:'Stack Overflow' as const,url:'https://stackoverflow.com/questions/123/troubleshooting',queries:['flaky tests']};
  assert.equal(hasEvidence(idea,[github,stack]),true);
  assert.equal(hasEvidence(idea,[github,{...stack,queries:['database migrations']}]),false);
  assert.equal(hasEvidence(idea,[github,{...stack,source:'Changelog'}]),false);
  assert.equal(hasEvidence(idea,[{...github,references:['https://stackoverflow.com/q/123']},stack]),false);
  assert.equal(hasEvidence(idea,[{...github,references:['https://github.com/x/y/issues/77']},{...stack,references:['https://github.com/x/y/issues/77#issuecomment-1']}]),false);
});

test('a Reddit shortlink or an unattributed verbatim cross-post is not independent confirmation',()=>{
  const forum:Evidence={...first,source:'Reddit',title:'Our experience',url:'https://www.reddit.com/r/devops/comments/abc12/our_experience/'};
  assert.equal(hasEvidence(idea,[forum,{...second,references:['http://redd.it/abc12#comment']}]),false);
  const body='The original trace disappears whenever the second run is successful, so our small team has to collect the logs by hand for every failure.';
  assert.equal(hasEvidence(idea,[{...forum,excerpt:body},{...second,excerpt:`Another site said: ${body}`}]),false);
});