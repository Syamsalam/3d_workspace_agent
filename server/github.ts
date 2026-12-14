import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { z } from 'zod';
import type { Review, Run } from '../shared/office.ts';
import type { Edits } from './copilot.ts';
import { openQaBox } from './windows-qa.ts';

export const targetSchema = z.object({ kind: z.enum(['new', 'existing']), repo: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/).refine(name => !name.endsWith('.git') && !name.includes('..')), base: z.string().max(120).regex(/^(?:[A-Za-z0-9][A-Za-z0-9._/-]*)?$/).refine(name => !name.includes('..') && !name.includes('//') && !name.endsWith('/') && !name.endsWith('.lock')) });
const clean = (message: string) => message.replace(/(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]+|(?:bearer|token)\s+\S+/gi, '[redacted]').replace(/\x1b\[[0-9;]*m/g, '').slice(-14000);
const safeExtension = /\.(?:[cm]?[jt]sx?|html?|css|scss|json|md|txt|svg|py|dart|ya?ml)$/i;
export function validPath(path: string) {
  return path.length <= 180 && path.split('/').every(part => /^[a-z\d][a-z\d_.@-]*$/i.test(part) && !part.endsWith('.') && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)) && !/(?:^|\/)(?:node_modules|credentials|secrets?|private[-_]?key|id_rsa)(?:[./_-]|$)/i.test(path);
}
function safeExport(path: string) {
  return path.length <= 240 && path.split('/').every(part => part.length > 0 && !/^(?:\.{1,2}|\.git|node_modules|\.env(?:\..*)?|\.npmrc|\.netrc|id_rsa|credentials\.json)$/i.test(part) && !/[<>:"\\|?*\x00-\x1f]/.test(part) && !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));
}
function safeText(value: string) { return !/-----BEGIN [^-]*PRIVATE KEY-----|github_pat_[\w]{20,}|gh[pousr]_[\w]{20,}/.test(value); }

function command(bin: string, args: string[], cwd: string, signal: AbortSignal, input?: string, timeout = 90000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { cwd, windowsHide: true, signal, timeout, maxBuffer: 2200000, encoding: 'utf8', env: { ...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }, (error, stdout, stderr) => {
      if (error) reject(Error((error as NodeJS.ErrnoException).code === 'ENOENT' ? `${bin} tidak ditemukan di PATH.` : `${bin}: ${clean(stderr || stdout || 'perintah gagal atau dibatalkan.')}`));
      else resolve(stdout);
    });
    child.stdin?.on('error', () => undefined); child.stdin?.end(input);
  });
}
const git = (args: string[], cwd: string, signal: AbortSignal, input?: string) => command('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', '-c', 'user.name=Lantai Studio', '-c', 'user.email=studio@localhost', ...args], cwd, signal, input);
const branchOf = (run: Run) => `studio/${run.id}`;
const head = (run: Run) => `refs/heads/${branchOf(run)}`;
type GitEntry = { mode: string; hash: string; path: string };
const dependencies=z.record(z.string(),z.string());
const packageManifest=z.object({name:z.string().optional(),version:z.string().optional(),dependencies:dependencies.optional(),devDependencies:dependencies.optional(),optionalDependencies:dependencies.optional(),peerDependencies:dependencies.optional(),scripts:dependencies.optional(),workspaces:z.unknown().optional()});
const registrySpec=/^[a-z\d~^*<>=|.+\s_-]+$/i;
const modulePath=/^(?:node_modules\/(?:@[\w.-]+\/)?[a-z\d][\w.-]*)(?:\/node_modules\/(?:@[\w.-]+\/)?[a-z\d][\w.-]*)*$/i;
const lockPackage=z.object({resolved:z.string(),integrity:z.string(),link:z.boolean().optional(),dependencies:dependencies.optional(),optionalDependencies:dependencies.optional(),peerDependencies:dependencies.optional()});

function verifiedLock(raw:Buffer|undefined,manifest:z.infer<typeof packageManifest>){
  if(!raw)throw Error('QA: dependensi memerlukan package-lock.json dari npm.');
  const lock=JSON.parse(raw.toString('utf8'));
  if(![2,3].includes(lock.lockfileVersion) || !lock.packages || !Object.hasOwn(lock.packages,''))throw Error('QA: gunakan lockfile npm v2/v3.');
  const allowedSpecs=(groups:(Record<string,string>|undefined)[])=>groups.every(group=>Object.values(group??{}).every(spec=>registrySpec.test(spec)));
  if(!allowedSpecs([manifest.dependencies,manifest.devDependencies,manifest.optionalDependencies,manifest.peerDependencies])) throw Error('QA: hanya dependensi registry npm publik yang diizinkan.');
  for(const [path,value] of Object.entries(lock.packages)){
    if(!path)continue;const item=lockPackage.safeParse(value);
    if(!modulePath.test(path) || !item.success || item.data.link || !allowedSpecs([item.data.dependencies,item.data.optionalDependencies,item.data.peerDependencies]))throw Error('QA: paket lokal, alias, workspace, atau sumber lain tidak didukung.');
    const url=URL.canParse(item.data.resolved)?new URL(item.data.resolved):null;
    if(url?.origin!=='https://registry.npmjs.org' || url.username || url.password || !/^sha(?:256|384|512)-[a-z\d+/]+=*$/i.test(item.data.integrity))throw Error('QA: paket harus memiliki integritas dan URL registry.npmjs.org.');
  }
  const {scripts:_scripts,workspaces:_workspaces,...installManifest}=manifest;
  return {manifest:JSON.stringify(installManifest),lock:JSON.stringify({name:manifest.name,version:manifest.version,lockfileVersion:3,packages:{...lock.packages,'':installManifest}})};
}

export function projectTools(root: string, gateway: { github?: (args: string[], cwd: string, signal: AbortSignal) => Promise<string>; origin?: (repo: string) => string } = {}) {
  const github = gateway.github ?? ((args: string[], cwd: string, signal: AbortSignal) => command('gh',args,cwd,signal));
  const directory = (run: Run) => join(root, run.id);
  async function entries(run: Run, signal: AbortSignal): Promise<GitEntry[]> {
    return (await git(['ls-files', '--stage', '-z'], directory(run), signal)).split('\0').filter(Boolean).map(line => {
      const tab = line.indexOf('\t'); const [mode, hash] = line.slice(0, tab).split(' '); return { mode, hash, path: line.slice(tab + 1) };
    });
  }
  async function prepare(run: Run, signal: AbortSignal) {
    if (!run.candidates.some(item => item.id === run.candidateId && item.status === 'approved')) throw Error('Aksi repo memerlukan kandidat yang disetujui pemilik.');
    const target = targetSchema.parse(run.target); await mkdir(root, { recursive: true });
    await github(['auth', 'status', '--hostname', 'github.com'], root, signal);
    const marker = `Lantai Studio project ${run.id}`;
    const inspect = async () => JSON.parse(await github(['repo', 'view', target.repo, '--json', 'nameWithOwner,description,isPrivate,viewerPermission,defaultBranchRef'], root, signal));
    let remote;
    try { remote = await inspect(); } catch (reason) {
      if (target.kind !== 'new' || !/not found|could not resolve|HTTP 404/i.test(String(reason))) throw reason;
      await github(['repo', 'create', target.repo, '--private', '--add-readme', '--description', marker], root, signal); remote = await inspect();
    }
    if (remote.nameWithOwner?.toLowerCase() !== target.repo.toLowerCase() || !['ADMIN','MAINTAIN','WRITE'].includes(remote.viewerPermission)) throw Error('Repo tujuan tidak tersedia dengan izin tulis.');
    if (target.kind === 'new' && (!remote.isPrivate || remote.description !== marker)) throw Error('Nama repo sudah digunakan. Pilih repo yang sudah ada atau nama baru.');
    const base = (target.kind === 'existing' && target.base) || remote.defaultBranchRef?.name;
    if (!base) throw Error('Repo perlu branch dasar dengan minimal satu commit.');
    const dir = directory(run); await mkdir(dir, { recursive: true }); await git(['init', '--quiet'], dir, signal);
    await git(['check-ref-format', `refs/heads/${base}`], dir, signal);
    await git(['config', 'remote.origin.url', gateway.origin?.(target.repo) ?? `https://github.com/${target.repo}.git`], dir, signal);
    await git(['fetch', '--no-tags', '--depth=1', 'origin', `refs/heads/${base}`], dir, signal);
    await git(['update-ref', 'refs/studio/base', 'FETCH_HEAD'], dir, signal); await git(['update-ref', head(run), 'FETCH_HEAD'], dir, signal);
    await git(['read-tree', 'FETCH_HEAD'], dir, signal); return base as string;
  }
  async function context(run: Run, signal: AbortSignal) {
    const dir = directory(run); const all = (await entries(run, signal)).filter(entry => entry.mode.startsWith('100') && validPath(entry.path) && safeExtension.test(entry.path) && !entry.path.endsWith('-lock.json'));
    const files: Record<string, string> = {}; let budget = 55000;
    for (const entry of all.slice(0, 60)) {
      if (budget <= 0) break;
      if (Number(await git(['cat-file', '-s', entry.hash], dir, signal)) > Math.min(14000, budget)) continue;
      const content = await git(['cat-file', 'blob', entry.hash], dir, signal);
      if (safeText(content)) { files[entry.path] = content; budget -= content.length; }
    }
    return { paths: all.slice(0, 250).map(entry => entry.path), files };
  }
  async function apply(run: Run, edit: Edits, signal: AbortSignal) {
    const dir = directory(run); const files = await entries(run, signal);
    const paths = new Set<string>();
    for (const file of edit.files) {
      const lower = file.path.toLowerCase(); const old = files.find(item => item.path.toLowerCase() === lower);
      if (!validPath(file.path) || !safeExtension.test(file.path) || !safeText(file.content) || paths.has(lower) || (old && (old.path !== file.path || !old.mode.startsWith('100')))) throw Error(`Perubahan file di luar izin: ${file.path.slice(0, 100)}`);
      paths.add(lower);
    }
    await git(['read-tree', head(run)], dir, signal);
    for (const file of edit.files) {
      const blob = (await git(['hash-object', '-w', '--stdin'], dir, signal, file.content)).trim();
      const mode = files.find(item => item.path === file.path)?.mode || '100644';
      await git(['update-index', '--add', '--cacheinfo', `${mode},${blob},${file.path}`], dir, signal);
    }
    const tree = (await git(['write-tree'], dir, signal)).trim();
    if (tree !== (await git(['rev-parse', `${head(run)}^{tree}`], dir, signal)).trim()) {
      const commit = (await git(['commit-tree', tree, '-p', head(run), '-m', `Studio: ${run.stage}`], dir, signal)).trim(); await git(['update-ref', head(run), commit], dir, signal);
    }
  }
  async function diff(run: Run, signal: AbortSignal) {
    const dir = directory(run); const revision = (await git(['rev-parse', head(run)], dir, signal)).trim();
    const patch = await git(['diff', '--no-ext-diff', '--no-textconv', 'refs/studio/base', revision, '--'], dir, signal);
    if (!patch.trim() || patch.length > 240000 || !safeText(patch)) throw Error('Diff kosong, melebihi batas review, atau mengandung data sensitif.');
    return { revision, diff: patch, branch: branchOf(run), base: run.target!.base };
  }
  async function test(run: Run, signal: AbortSignal): Promise<Review> {
    const revision=await diff(run,signal),dir=directory(run);
    const tree=(await git(['ls-tree','-rlz','--full-tree',revision.revision],dir,signal)).split('\0').filter(Boolean);
    if(tree.length>1200)throw Error('Repo melebihi batas runner QA (1200 file).');
    const seen=new Set<string>();const snapshot=new Map<string,Buffer>();let total=0;
    for(const entry of tree){
      const tab=entry.indexOf('\t');const [mode,kind,hash,length]=entry.slice(0,tab).trim().split(/\s+/);const path=entry.slice(tab+1),key=path.toLowerCase();
      if(kind!=='blob' || !['100644','100755'].includes(mode) || !safeExport(path) || seen.has(key))throw Error('Snapshot QA mengandung path, symlink, atau submodule yang tidak didukung.');
      seen.add(key);const size=Number(length);total+=size;if(!Number.isSafeInteger(size) || total>12000000 || size>2000000)throw Error('Snapshot QA terlalu besar.');
      const blob=await new Promise<Buffer>((resolve,reject)=>execFile('git',['cat-file','blob',hash],{cwd:dir,signal,timeout:12000,maxBuffer:2100000,encoding:'buffer',windowsHide:true},(error,stdout)=>error?reject(error):resolve(stdout)));
      if(!safeText(blob.toString('latin1')))throw Error('Snapshot QA berisi material sensitif.');snapshot.set(path,blob);
    }
    const testFiles=[...snapshot.keys()].filter(path=>/(?:^|\/)(?:test-[\w.-]+|[\w.-]+\.test)\.[cm]?js$/i.test(path));
    if(!testFiles.length)throw Error('QA memerlukan minimal satu berkas uji Node (*.test.js, *.test.mjs, atau test-*.js).');
    const manifest=packageManifest.parse(JSON.parse(snapshot.get('package.json')?.toString('utf8')??'{}'));
    if(manifest.workspaces)throw Error('QA: workspace npm multi-paket belum didukung.');
    const usesDeps=[manifest.dependencies,manifest.devDependencies,manifest.optionalDependencies,manifest.peerDependencies].some(group=>Object.keys(group??{}).length>0);
    const install=usesDeps?verifiedLock(snapshot.get('package-lock.json'),manifest):null;
    const box=await openQaBox(signal);const reports:string[]=[`Windows AppContainer / Node ${process.version} / ${revision.revision}`];
    try{
      if(install){
        await writeFile(join(box.project,'package.json'),install.manifest);await writeFile(join(box.project,'package-lock.json'),install.lock);
        const deps=await box.installLocked();if(deps.code!==0)throw Error(`QA: npm ci gagal (exit ${deps.code}): ${clean(deps.output).slice(-600)}`);
        reports.push('npm ci --ignore-scripts: exit 0');
      }
      for(const [path,content] of snapshot){signal.throwIfAborted();const dest=join(box.project,path);await mkdir(dirname(dest),{recursive:true});await writeFile(dest,content);}
      const args=['--test','--test-isolation=none','--test-concurrency=1','--test-reporter=tap','--',...testFiles];
      const tap=await box.run(args,120000);reports.push(`node --test --test-isolation=none --test-concurrency=1 / exit ${tap.code}\n${clean(tap.output)}`);
      let passed=tap.code===0 && /^# pass [1-9]\d*\s*$/m.test(tap.output) && /^# fail 0\s*$/m.test(tap.output);
      for(const script of ['test','build'] as const){
        if(!passed || !manifest.scripts?.[script])continue;
        const result=await box.npmScript(script);reports.push(`npm run ${script} / exit ${result.code}\n${clean(result.output)}`);passed=result.code===0;
      }
      signal.throwIfAborted();return {...revision,passed,qaRevision:revision.revision,report:reports.join('\n\n').slice(-26000)};
    }finally{await box.close();}
  }
  async function publish(run: Run, signal: AbortSignal) {
    const current = await diff(run, signal); const target = targetSchema.parse(run.target);
    if (!run.approvedRevision || current.revision !== run.approvedRevision || run.review?.qaRevision !== current.revision || !run.review.passed || current.diff !== run.review.diff || run.review.base !== target.base) throw Error('Revisi berubah. QA dan persetujuan baru diperlukan.');
    const args = ['pr','list','--repo',target.repo,'--state','all','--head',current.branch,'--base',target.base,'--json','url,headRefOid,isCrossRepository'];
    const previous = JSON.parse(await github(args, root, signal)) as { url: string; headRefOid: string; isCrossRepository: boolean }[];
    const existing = previous.find(item => !item.isCrossRepository && item.headRefOid === current.revision); if (existing) return existing.url;
    const dir = directory(run); const base = (await git(['rev-parse','refs/studio/base'], dir, signal)).trim();
    if (!(await git(['ls-remote','--heads','origin',`refs/heads/${target.base}`],dir,signal)).startsWith(`${base}\t`)) throw Error('Base branch berubah. Mulai putaran baru, lalu tinjau perubahan kembali.');
    await git(['push','origin',`${current.revision}:${head(run)}`], dir, signal);
    const idea = run.candidates.find(item => item.id === run.candidateId)!;
    const url = (await github(['pr','create','--repo',target.repo,'--base',target.base,'--head',current.branch,'--title',idea.title,'--body',`Proyek disetujui di Lantai Studio.\n\n${idea.feature}\n\nQA: ${current.revision}\n\nRun: ${run.id}`],dir,signal)).trim();
    if (!url.startsWith(`https://github.com/${target.repo}/pull/`)) throw Error('URL PR belum terkonfirmasi. Coba lagi untuk mencari PR yang sudah dibuat.');
    return url;
  }
  return { prepare, context, apply, test, publish };
}
export type Projects = ReturnType<typeof projectTools>;