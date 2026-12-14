import { mkdir, open, readFile, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { Ledger, Office } from './workflow.ts';
import { projectTools } from './github.ts';
import { makeApi } from './api.ts';
import { collectEvidence } from './research.ts';
import { discoverForums } from './agent-reach.ts';

const home = process.env.OFFICE_DATA_DIR || join(process.env.LOCALAPPDATA || join(homedir(), '.local','share'), 'OfficeAgent', 'data');
await mkdir(home, { recursive: true }); const pidFile = join(home, 'owner.pid');
try { const pid = Number(await readFile(pidFile,'utf8')); if (pid > 0) { try { process.kill(pid, 0); } catch (reason) { if ((reason as NodeJS.ErrnoException).code === 'ESRCH') await unlink(pidFile); } } } catch (reason) { if ((reason as NodeJS.ErrnoException).code !== 'ENOENT') throw reason; }
const lease = await open(pidFile, 'wx').catch(() => { throw Error('Satu kantor sudah menggunakan direktori data ini. Gunakan instance yang sedang berjalan.'); });
await lease.writeFile(String(process.pid)); await lease.close();
const ledger = new Ledger(join(home,'studio.sqlite')); const office = new Office(ledger, {
  projects:projectTools(join(home,'projects')), collect:(targets,signal)=>collectEvidence(targets,signal,fetch,discoverForums),
}); const app = makeApi(office);
const host = '127.0.0.1'; const first = Number(process.env.PORT || 4173);
async function available(port: number) { return new Promise<boolean>(resolve => { const probe = createServer(); probe.once('error', () => resolve(false)); probe.listen(port, host, () => probe.close(() => resolve(true))); }); }
let port = first; while (port < first + 30 && !(await available(port))) port++;
if (process.argv.includes('--production')) {
  await app.register((await import('@fastify/static')).default, { root: resolve('dist/web') });
} else {
  const vite = await (await import('vite')).createServer({ server: { middlewareMode: true, hmr: { server: app.server } }, appType: 'spa' });
  await app.register((await import('@fastify/middie')).default);
  app.use((req, res, next) => {
    if (req.url?.startsWith('/api/')) return next();
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) { res.writeHead(403); res.end(); return; }
    vite.middlewares(req, res, next);
  });
  app.addHook('onClose', () => vite.close());
}
const close = async () => { office.active?.abort(); await office.work; await app.close(); ledger.db.close(); await unlink(pidFile).catch(() => undefined); process.exit(0); };
process.once('SIGINT', close); process.once('SIGTERM', close);
await app.listen({ port, host }); console.log(`Lantai Studio: http://${host}:${port}`);