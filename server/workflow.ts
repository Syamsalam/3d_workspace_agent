import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { communities, productFormats, sourcePlatform, hasEvidence, canPublish, stageRole, type RoleId, type Run, type SearchTarget, type Snapshot, type Stage, type Target } from '../shared/office.ts';
import { askCopilot, artifactSchema, editsSchema, type Ask } from './copilot.ts';
import { citationDesk, collectEvidence, proposals, readResearchPlan, type ResearchResult } from './research.ts';
import { targetSchema, type Projects } from './github.ts';

export class Ledger extends EventEmitter {
  db: DatabaseSync;
  constructor(path: string) {
    super(); this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS clock(id INTEGER PRIMARY KEY, seq INTEGER); INSERT OR IGNORE INTO clock VALUES(1,0)');
  }
  get(id?: string): Run | null {
    const row = id ? this.db.prepare('SELECT data FROM runs WHERE id=?').get(id) : this.db.prepare('SELECT data FROM runs ORDER BY rowid DESC LIMIT 1').get();
    return row ? JSON.parse(String(row.data)) : null;
  }
  version() { return Number(this.db.prepare('SELECT seq FROM clock WHERE id=1').get()?.seq); }
  save(run: Run) {
    this.db.exec('BEGIN IMMEDIATE');
    try { this.db.prepare('INSERT INTO runs(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(run.id, JSON.stringify(run)); this.db.exec('UPDATE clock SET seq=seq+1 WHERE id=1; COMMIT'); }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
    this.emit('change', this.version());
  }
  snapshot(id?: string): Snapshot {
    const rows = this.db.prepare("SELECT id,json_extract(data,'$.topic') AS topic,json_extract(data,'$.status') AS status,json_extract(data,'$.created') AS created FROM runs ORDER BY rowid DESC LIMIT 40").all();
    return { run: this.get(id), history: rows as unknown as Snapshot['history'] };
  }
}
const now = () => new Date().toISOString();
function log(run: Run, message: string, role: RoleId = stageRole[run.stage]) {
  run.logs.push({ id: randomUUID(), time: now(), role, message });
}
const next: Partial<Record<Stage, Stage>> = { plan:'collect', collect: 'ideas', prepare: 'delivery', delivery: 'design', design: 'rd', rd: 'fullstack', fullstack: 'mobile', mobile: 'qa', qa: 'devops' };
function beginNewPlan(run:Run,intent:'deepen'|'rework',revisitId?:string){
  const previousQueries=[...new Set([...(run.research?.previousQueries??[]),...run.evidence.flatMap(item=>item.searchPhrases??item.queries??[]),...(run.research?.plan?.tracks.flatMap(track=>track.symptomQuery?[track.query,track.symptomQuery]:[track.query])??[])])].slice(-18);
  run.research={intent,revisitId,previousQueries,evidenceIds:[]};run.stage='plan';run.attempts=0;
}
const instructions = {
  delivery: 'Buat backlog fitur pertama, urutan dan kriteria penerimaan yang dapat diuji.',
  design: 'Susun alur pengguna, kebutuhan aksesibilitas dan wireframe tekstual ringkas. Pisahkan hipotesis dari fakta.',
  rd: 'Analisis kelayakan teknis, baseline, risiko dan eksperimen minimum. Jangan mengarang hasil eksperimen.',
  devops: 'Siapkan ringkasan PR dan checklist kesiapan rilis dari diff dan hasil QA aktual. Jangan mengaku deploy atau publish.',
};
export type WorkerInputs = { projects: Projects; ask?: Ask; collect?: (targets:SearchTarget[],signal:AbortSignal)=>Promise<ResearchResult> };
export class Office {
  ledger: Ledger; tools: WorkerInputs; active?: AbortController; work: Promise<void> = Promise.resolve();
  constructor(ledger: Ledger, tools: WorkerInputs) {
    this.ledger = ledger; this.tools = tools;
    const last = ledger.get(); if (last?.status === 'running') { last.status = 'blocked'; last.error = 'Runtime berhenti. Lanjutkan dari tahap terakhir yang tersimpan.'; log(last, last.error); ledger.save(last); }
  }
  current(id: string) { const run = this.ledger.get(); if (!run || run.id !== id) throw Error('Putaran bukan putaran aktif.'); return run; }
  enqueue(run: Run) {
    if (this.active) throw Error('Worker masih menyelesaikan tugas sebelumnya.');
    run.status = 'running'; delete run.error; this.ledger.save(run);
    const controller = new AbortController(); this.active = controller;
    this.work = Promise.resolve().then(async () => {
      try {
        while (run.status === 'running') {
          controller.signal.throwIfAborted(); await this.step(run, controller.signal); controller.signal.throwIfAborted();
          this.ledger.save(run);
        }
      } catch (reason) {
        if (!controller.signal.aborted) { run.status = 'blocked'; run.error = String(reason instanceof Error ? reason.message : reason).slice(0, 800); log(run, run.error); this.ledger.save(run); }
      } finally { this.active = undefined; }
    });
    return run.id;
  }
  start() {
    const last = this.ledger.get(); if (last && !['published','cancelled','closed'].includes(last.status)) throw Error('Selesaikan atau hentikan putaran yang sedang terbuka.');
    const run: Run = { id: randomUUID(), topic:'Pencarian peluang produk', created: now(), stage:'plan', status:'running', evidence:[], candidates:[], notes:[], logs:[], artifacts:{}, repairs:0, attempts:0, research:{evidenceIds:[]} };
    log(run,'Pemilik menugaskan PM untuk mencari peluang produk.');return this.enqueue(run);
  }
  decision(id: string, candidateId: string, action: 'approve' | 'reject' | 'rework', target?: Target) {
    const run = this.current(id); const candidate = run.candidates.find(item => item.id === candidateId);
    if (action === 'approve' && candidate?.status === 'approved' && run.candidateId === candidateId && run.target?.repo === target?.repo && run.target?.kind === target?.kind) return;
    if (run.status !== 'decision' || candidate?.status !== 'pending') throw Error('Kandidat tidak sedang menunggu keputusan.');
    if (action === 'approve') {
      if (!hasEvidence(candidate, run.evidence)) throw Error('Bukti tidak cukup untuk menyetujui proyek.');
      run.target = targetSchema.parse(target); run.candidateId = candidateId; candidate.status = 'approved'; run.stage = 'prepare';
      for (const other of run.candidates) if (other.status === 'pending') other.status = 'rejected';
      log(run, `Pemilik menyetujui ${candidate.title} untuk ${run.target.repo}.`, 'pm'); this.enqueue(run); return;
    }
    candidate.status = action === 'reject' ? 'rejected' : 'rework'; log(run, `${candidate.title}: ${action === 'reject' ? 'ditolak' : 'riset ulang diminta'}.`, 'pm');
    if (action === 'rework') {
      for (const other of run.candidates) if (other.status === 'pending') other.status='rework';
      beginNewPlan(run,'rework',candidateId);this.enqueue(run);
    }
    else { if (!run.candidates.some(item => item.status === 'pending')) {run.status='closed';if(run.research)run.research.summary='Tidak ada kandidat terpilih setelah peninjauan pemilik.';} this.ledger.save(run); }
  }
  cancel(id: string) {
    const run = this.current(id); if (['closed','cancelled','published'].includes(run.status) || (run.status === 'running' && run.stage === 'publish')) throw Error('Tahap ini tidak dapat dihentikan.');
    this.active?.abort(); run.status = 'cancelled'; log(run, 'Putaran dihentikan oleh pemilik.'); this.ledger.save(run);
  }
  retry(id: string) {
    const run = this.current(id); if (run.status !== 'blocked' || run.attempts >= 3) throw Error('Tahap tidak bisa diulang. Hentikan lalu mulai putaran baru.');
    run.attempts++; log(run, `Mencoba kembali tahap ${run.stage}.`); this.enqueue(run);
  }
  deepen(id:string){
    const run=this.current(id);
    if(run.status!=='closed' || run.stage!=='ideas' || run.target || run.candidateId || run.candidates.some(idea=>idea.status==='pending'||idea.status==='approved'))throw Error('Hanya putaran riset yang sudah ditutup tanpa proyek terpilih yang dapat diperdalam.');
    beginNewPlan(run,'deepen');log(run,'PM ditugaskan mencari jalur lain dalam putaran ini.','pm');return this.enqueue(run);
  }
  publish(id: string, revision: string) {
    const run = this.current(id); if ((run.status === 'published' || (run.status === 'running' && run.stage === 'publish')) && revision === run.approvedRevision) return;
    if (!canPublish(run, revision)) throw Error('Publikasi memerlukan QA lulus dan persetujuan revisi yang sama.');
    run.approvedRevision = revision; run.stage = 'publish'; log(run, `Pemilik menyetujui publikasi ${revision.slice(0, 10)}.`); this.enqueue(run);
  }
  private async step(run: Run, signal: AbortSignal) {
    const stage = run.stage; const ask = this.tools.ask ?? askCopilot; const projects = this.tools.projects;
    const chosen = run.candidates.find(item => item.id === run.candidateId);
    if (!['plan','collect','ideas'].includes(stage) && (!chosen || chosen.status !== 'approved' || !run.target)) throw Error('Tidak ada proyek dan tujuan yang disetujui.');
    const brief = { candidate: chosen, artifacts: run.artifacts, target: run.target };
    if(stage==='plan'){
      const research=run.research??{evidenceIds:[]};const initial=!research.intent;
      const goal=initial?'Buat 2-3 jalur dengan setidaknya dua bentuk produk NON-SaaS yang berbeda.':research.intent==='rework'?'Cari 1-3 jalur untuk menguji ulang masalah kandidat yang diminta atau membandingkan alternatif.':'Pilih 1-3 jalur baru setelah putaran tidak menghasilkan pilihan.';
      const prompt=`Anda sendiri menentukan apa yang dicari; jangan minta ide atau kata kunci kepada pemilik. ${goal} Mulai dari hambatan pekerjaan nyata untuk audiens tertentu, tidak terbatas pada programmer atau langganan. Bentuk produk adalah hipotesis, bukan ide yang sudah disetujui. Pilih yang layak dikerjakan tim kecil (desain, web/mobile, data, QA), dengan MVP yang bisa diuji di Node 24 Windows; untuk mobile prioritaskan PWA. Jangan mengarang temuan, ukuran pasar, atau URL. Untuk tiap jalur pilih frasa masalah bahasa Inggris 2-5 kata yang mungkin dipakai pelapor di dua platform; hindari kata generik, URL, operator pencarian, serta mengulang semua kueri lama. Pilih ID komunitas dan bentuk produk persis dari katalog DATA. Uraian untuk pemilik dalam bahasa Indonesia. JSON: {"title":"judul pencarian","tracks":[{"format":"ID katalog","audience":"pengguna","question":"pertanyaan riset","query":"english search terms","community":"ID komunitas"}]}.`;
      const angles='Tambahkan symptomQuery pada tiap track: 2-5 kata bahasa Inggris yang menggambarkan gejala dalam bahasa pengguna, berbeda dari query teknis tetapi mengenai hambatan yang sama. Pertahankan satu istilah jangkar yang spesifik. Contoh: query "playwright flaky retries", symptomQuery "playwright intermittent failures". Kedua frasa untuk pencarian publik: jangan sertakan nama privat, data pemilik, kode repo, token, email atau URL.';
      const answer=await ask('pm',`${prompt}\n${angles}`,{phase:'plan',intent:research.intent??'discover',formats:productFormats,communities:Object.fromEntries(Object.entries(communities).map(([id,site])=>[id,site.name])),previousQueries:research.previousQueries??[],previousCandidates:run.candidates.slice(-6).map(item=>({title:item.title,problem:item.problem,status:item.status})),revisit:run.candidates.find(item=>item.id===research.revisitId)?.title,recentSearches:this.ledger.snapshot().history.filter(item=>item.id!==run.id).slice(0,5).map(item=>item.topic)},signal);
      const plan=readResearchPlan(answer,initial,research.previousQueries??[]);
      if(initial)run.topic=plan.title;run.research={...research,plan,focus:plan.title,evidenceIds:[]};
      log(run,`PM menyusun ${plan.tracks.length} jalur pencarian: ${plan.tracks.map(track=>track.query).join('; ')}.`);
    }else if (stage === 'collect') {
      const plan=run.research?.plan;
      if(!plan){beginNewPlan(run,'deepen');log(run,'PM akan menyusun rencana sebelum melanjutkan riset lama.');return;}
      const { evidence, notes, unavailable } = await (this.tools.collect ?? collectEvidence)(plan.tracks.map(({query,community,symptomQuery})=>({query,community,...(symptomQuery?{symptomQuery}:{})})),signal);
      run.evidence = [...new Map([...run.evidence, ...evidence].map(item => [item.id, item])).values()]; run.notes.push(...notes);
      run.research={ ...run.research,evidenceIds:evidence.map(item=>item.id) };
      if (unavailable) throw Error(`Sumber riset belum tersedia. ${notes[0]}`);
      log(run, `${evidence.length} bukti dikumpulkan dari sumber publik.`);
    } else if (stage === 'ideas') {
      const current=run.research?run.evidence.filter(item=>run.research!.evidenceIds.includes(item.id)):run.evidence;
      const focus=run.research?.focus??run.topic;const citations=citationDesk(current,focus,run.research?.plan?.tracks);
      const reports=current.filter(item=>item.source!=='Changelog');
      let summary=`${reports.length} laporan dari ${new Set(reports.map(item=>sourcePlatform(item.source))).size} platform; tidak ada pasangan laporan independen untuk jalur masalah yang sama.`;
      let count=0;
      if(citations.groups.length){
        const prompt='Usulkan 0-3 kandidat produk untuk dipilih pemilik, bukan hanya SaaS. Pilih bentuk yang paling sederhana untuk pengguna; sebutkan fitur pertama yang dapat diuji. DATA.groups.options berisi pasangan laporan lintas platform. Semua repo GitHub dihitung SATU platform; semua komunitas Stack Exchange juga SATU platform. Pilih pairId yang tersedia hanya jika kedua cuplikan mendukung satu hambatan pengguna spesifik. Jelaskan apa yang ditunjukkan masing-masing sumber, dengan nama platform atau judul pendek, bukan ID internal. Kesamaan kata kunci bukan bukti. Abaikan promosi dan kutipan ulang; changelog hanya konteks. Nyatakan alternatif dan risiko; bedakan sinyal masalah dari kesediaan membayar. Bila tidak ada pasangan yang mendukung, kembalikan ideas kosong dengan alasan. Jangan memulai proyek, memilih repo, atau menyetujui kandidat. JSON: {"ideas":[{"title":"...","format":"ID bentuk produk dari DATA.formats","audience":"...","problem":"...","feature":"...","alternative":"...","risk":"...","pairId":"P<n>"}],"reason":"..."}.';
        const answer=proposals.parse(await ask('pm',prompt,{phase:'ideas',topic:run.topic,focus,formats:productFormats,groups:citations.groups,prior:run.candidates.map(item=>item.title)},signal));
        const supported=answer.ideas.map(citations.resolve).filter(idea=>idea!==null);count=supported.length;
        for(const idea of supported)run.candidates.push({...idea,id:randomUUID(),status:'pending'});
        const dropped=answer.ideas.length-count;
        if(dropped)run.notes.push(`${dropped} usulan PM disisihkan karena ID kutipan tidak valid atau laporannya tidak independen.`);
        summary=count?`${count} kandidat menunggu keputusan Anda.`:dropped?'Usulan PM tidak lolos pemeriksaan kutipan independen.':answer.reason || 'Laporan lintas komunitas ditemukan, tetapi PM belum menemukan hambatan yang sama pada dua laporan.';
      }
      run.research={...run.research,focus,evidenceIds:current.map(item=>item.id),summary};run.status=count?'decision':'closed';log(run,summary);return;
    } else if (stage === 'prepare') {
      run.target!.base = await projects.prepare(run, signal); log(run, `Branch kerja disiapkan dari ${run.target!.base}.`);
    } else if (stage === 'fullstack' || stage === 'mobile' || stage === 'qa') {
      const lastWriter=run.logs.findLast(entry=>['fullstack','mobile','qa'].includes(entry.role) && /^\d+ file diproses\./.test(entry.message));
      const prepared=stage==='qa' && (run.qaPrepared ?? Boolean(run.artifacts.qa && lastWriter?.role==='qa'));
      if(!prepared){
        const request = stage === 'qa' ? 'Tambahkan atau perbaiki uji penerimaan sungguhan menggunakan node:test (*.test.js atau *.test.mjs). Jangan menghapus, melemahkan, atau memalsukan tes. Jangan mengklaim hasil eksekusi.' : stage === 'mobile' ? 'Periksa kebutuhan seluler dari brief. Sesuaikan file bila relevan; bila tidak, jelaskan dan kembalikan files kosong.' : 'Implementasikan fitur pertama secara nyata dalam source. Untuk repo kosong gunakan Node/browser tanpa dependensi dan node:test. Hormati stack existing; sertakan file lengkap, bukan placeholder. Perbaiki kegagalan QA yang dilampirkan.';
        const edit = editsSchema.parse(await ask(stage, `${request} Target QA: Node 24 native Windows, tanpa layanan container, tanpa WSL, dan tanpa jaringan selama tes/build. Gunakan skrip portabel dan dependensi ringan. Bentuk: {"summary":"...","files":[{"path":"relative/path.js","content":"isi lengkap"}]}. Jangan menyentuh kredensial, konfigurasi Git, atau workflow CI.`, { ...brief, project: await projects.context(run, signal), previousQA: run.review?.report }, signal));
        await projects.apply(run, edit, signal); run.artifacts[stage] = edit.summary; log(run, `${edit.files.length} file diproses. ${edit.summary.slice(0, 140)}`);
        if(stage==='qa'){signal.throwIfAborted();run.qaPrepared=true;this.ledger.save(run);}
      }else log(run,'Mengulang tes yang sudah disiapkan pada revisi Git saat ini.','qa');
      if (stage === 'qa') {
        run.review = await projects.test(run, signal); run.qaPrepared=false;run.artifacts.qa += `\n\n${run.review.report}`;
        if (!run.review.passed) {
          run.stage = 'fullstack'; log(run, 'QA gagal; laporan dikembalikan ke Full-stack.', 'qa');
          if (++run.repairs >= 2) throw Error('QA gagal dua kali. Tinjau laporan sebelum melanjutkan.'); return;
        }
      }
    } else if (stage === 'publish') {
      run.pr = await projects.publish(run, signal); run.status = 'published'; log(run, 'Pull request tersedia. Merge tetap keputusan pemilik.'); return;
    } else {
      const result = artifactSchema.parse(await ask(stage, `${instructions[stage]} Bentuk: {"summary":"..."}.`, { ...brief, review: stage === 'devops' ? run.review : undefined }, signal)); run.artifacts[stage] = result.summary; log(run, 'Hasil kerja tersimpan.');
      if (stage === 'devops') { run.status = 'review'; log(run, 'Diff dan hasil QA menunggu persetujuan publikasi.'); return; }
    }
    run.stage = next[stage]!; run.attempts = 0;
  }
}