import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import { z } from 'zod';
import { Office } from './workflow.ts';
import { targetSchema } from './github.ts';

const id = z.uuid();
const decision = z.strictObject({ id, candidateId: id, action: z.enum(['approve','reject','rework']), target: targetSchema.optional() });
export function makeApi(office: Office) {
  const app = Fastify({ logger: false, bodyLimit: 16000 }); const owner = randomBytes(32).toString('hex');
  app.addHook('onRequest', async (request, reply) => {
    const host = request.headers.host || '';
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(host)) return reply.code(403).send({ error: 'Host bukan loopback.' });
    reply.header('X-Content-Type-Options', 'nosniff').header('X-Frame-Options','DENY').header('Referrer-Policy','no-referrer');
    if (!request.url.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    const origin = request.headers.origin;
    if ((origin && origin !== `http://${host}`) || request.headers['sec-fetch-site'] === 'cross-site') return reply.code(403).send({ error: 'Origin tidak diizinkan.' });
    if (request.url === '/api/session' && request.method === 'GET' && request.headers['x-studio-client'] === 'lantai') return;
    if (!request.headers.cookie?.split(/;\s*/).includes(`studio_owner=${owner}`) || (request.method !== 'GET' && (!origin || request.headers['x-studio-client'] !== 'lantai'))) return reply.code(403).send({ error: 'Sesi pemilik diperlukan. Muat ulang halaman.' });
  });
  app.setErrorHandler((error: Error, _request, reply) => {
    const invalid = error instanceof z.ZodError; reply.code(invalid ? 400 : 409).send({ error: invalid ? 'Parameter atau tujuan repo tidak valid.' : error.message.slice(0, 500) });
  });
  app.get('/api/session', async (_request, reply) => { reply.header('Set-Cookie', `studio_owner=${owner}; HttpOnly; SameSite=Strict; Path=/`); return { ok: true }; });
  app.get('/api/office', async request => { const query = z.object({ run: id.optional() }).parse(request.query); return office.ledger.snapshot(query.run); });
  app.get('/api/events', (request, reply) => {
    reply.hijack(); const stream = reply.raw;
    stream.writeHead(200, { 'Content-Type': 'text/event-stream','Cache-Control':'no-store','Connection':'keep-alive','X-Accel-Buffering':'no' });
    const send = (version: number) => stream.write(`id: ${version}\ndata: ${version}\n\n`);
    office.ledger.on('change', send); send(office.ledger.version());
    const heartbeat = setInterval(() => stream.write(': alive\n\n'), 20000);
    request.raw.on('close', () => { clearInterval(heartbeat); office.ledger.off('change', send); });
  });
  app.post('/api/research', async (request,reply) => {z.strictObject({}).default({}).parse(request.body);return reply.code(202).send({id:office.start()});});
  app.post('/api/deepen', async (request,reply) => {const body=z.strictObject({id}).parse(request.body);return reply.code(202).send({id:office.deepen(body.id)});});
  app.post('/api/decision', async request => { const body = decision.parse(request.body); office.decision(body.id, body.candidateId, body.action, body.target); return { ok: true }; });
  app.post('/api/cancel', async request => { office.cancel(z.object({ id }).parse(request.body).id); return { ok: true }; });
  app.post('/api/retry', async request => { office.retry(z.object({ id }).parse(request.body).id); return { ok: true }; });
  app.post('/api/publish', async request => { const body = z.object({ id, revision: z.string().regex(/^[a-f0-9]{40,64}$/) }).parse(request.body); office.publish(body.id, body.revision); return { ok: true }; });
  return app;
}