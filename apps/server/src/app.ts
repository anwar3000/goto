import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import type { PointsRequest, SyncRequest } from '@goto/shared';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { authenticate, hashPassword, login, logout, normalizeName, verifyPassword } from './auth.ts';
import { isUuid, loadPoints, storePoints, syncRecords } from './sync.ts';
import { resolveLink } from './resolve.ts';

declare module 'fastify' { interface FastifyRequest { user: { userId: string; username: string }; token: string } }

const MIME = ['image/jpeg', 'image/png', 'image/webp', 'audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg'];
const NATIVE_ORIGINS = ['https://localhost', 'capacitor://localhost'];

export async function buildApp(db: Db, cfg: Config, opts: { logger?: boolean; fetch?: typeof fetch } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ? { level: 'info', redact: ['req.headers.authorization'] } : false,
    trustProxy: cfg.trustProxy, bodyLimit: 12 * 1024 * 1024,
  });
  const fail = (code: number, message: string) => Object.assign(new Error(message), { statusCode: code });

  await app.register(cors, { origin: NATIVE_ORIGINS, allowedHeaders: ['authorization', 'content-type'], methods: ['GET', 'POST', 'PUT', 'DELETE'], maxAge: 86400 });
  await app.register(rateLimit, { global: true, max: 600, timeWindow: '1 minute' });
  app.addHook('onSend', async (_q, r) => {
    r.headers({
      'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY',
      'strict-transport-security': 'max-age=31536000',
      'permissions-policy': 'geolocation=(self), camera=(self), microphone=(self)',
      // Map tiles come from whichever provider the user picks, so images and connections allow any https host.
      'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; media-src 'self' blob:; connect-src 'self' https: data: blob:; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
    });
  });
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const code = err.statusCode ?? 500;
    if (code >= 500) req.log.error(err);
    reply.code(code).send({ error: code >= 500 ? 'The server had a problem. Try again in a moment.' : err.message });
  });
  app.addContentTypeParser(MIME, { parseAs: 'buffer', bodyLimit: cfg.mediaMaxBytes }, (_r, b, done) => done(null, b));

  const auth = { preHandler: async (req: FastifyRequest) => {
    const t = /^Bearer ([\w-]{20,})$/.exec(req.headers.authorization ?? '')?.[1];
    const u = t ? await authenticate(db, t) : null;
    if (!u) throw fail(401, 'Sign in again.');
    req.user = u; req.token = t!;
  } };

  app.get('/api/health', async () => { await db.query('SELECT 1'); return { ok: true, version: cfg.version }; });

  // ---- account ----
  const tries = new Map<string, { n: number; until: number }>();
  app.post<{ Body: { username?: string; password?: string; device?: string } }>('/api/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { username, password, device } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password || password.length > 500) throw fail(400, 'Enter your username and password.');
    const key = normalizeName(username).slice(0, 64), now = Date.now(), t = tries.get(key);
    if (tries.size > 5000) tries.clear();
    if (t && t.until > now && t.n >= 30) throw fail(429, 'Too many attempts. Wait 15 minutes and try again.');
    const s = await login(db, username, password, String(device ?? ''));
    if (!s) { tries.set(key, t && t.until > now ? { n: t.n + 1, until: t.until } : { n: 1, until: now + 900000 }); throw fail(401, 'That username and password do not match.'); }
    tries.delete(key);
    return s;
  });
  app.post('/api/logout', auth, async (req) => { await logout(db, req.token); return { ok: true }; });
  app.get('/api/me', auth, async (req) => ({ ...req.user, version: cfg.version }));

  const checkPassword = async (req: FastifyRequest, pw: unknown) => {
    const u = (await db.query('SELECT password_hash FROM users WHERE id=$1', [req.user.userId])).rows[0];
    if (typeof pw !== 'string' || !(await verifyPassword(pw, u.password_hash))) throw fail(403, 'That password is not correct.');
  };
  const strict = { ...auth, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } };
  app.post<{ Body: { current?: string; next?: string } }>('/api/account/password', strict, async (req) => {
    await checkPassword(req, req.body?.current);
    if (typeof req.body.next !== 'string' || req.body.next.length < 8) throw fail(400, 'Password must be at least 8 characters.');
    const h = await hashPassword(req.body.next);
    await db.tx(async (q) => {
      await q.query('UPDATE users SET password_hash=$2 WHERE id=$1', [req.user.userId, h]);
      await q.query('DELETE FROM sessions WHERE user_id=$1', [req.user.userId]); // every device signs in again
    });
    return { ok: true };
  });
  app.post<{ Body: { password?: string } }>('/api/account/delete', strict, async (req) => {
    await checkPassword(req, req.body?.password);
    await db.query('DELETE FROM users WHERE id=$1', [req.user.userId]);
    await rm(join(cfg.dataDir, 'media', req.user.userId), { recursive: true, force: true });
    return { ok: true };
  });

  // ---- sync ----
  app.post<{ Body: SyncRequest }>('/api/sync', auth, async (req) => {
    const b = req.body;
    if (!b || !Array.isArray(b.changes) || b.changes.length > 1000 || !Number.isSafeInteger(b.since) || b.since < 0) throw fail(400, 'Bad sync request.');
    return db.tx((q) => syncRecords(q, req.user.userId, { deviceId: String(b.deviceId ?? '').slice(0, 64), since: b.since, changes: b.changes }));
  });
  app.post<{ Body: PointsRequest }>('/api/points', auth, async (req) => {
    const { trackId, points } = req.body ?? {};
    if (!isUuid(trackId) || !Array.isArray(points) || points.length > 5000) throw fail(400, 'Bad points request.');
    return storePoints(db, req.user.userId, trackId, points);
  });
  app.get<{ Params: { id: string }; Querystring: { after?: string } }>('/api/tracks/:id/points', auth, async (req) => {
    if (!isUuid(req.params.id)) throw fail(404, 'No such journey.');
    const points = await loadPoints(db, req.user.userId, req.params.id, Math.max(-6e13, Math.min(8e15, Number(req.query.after ?? 0) || 0)));
    return { points, more: points.length === 10000 };
  });

  // ---- photos and voice notes ----
  const mediaPath = (u: string, id: string) => join(cfg.dataDir, 'media', u, id.toLowerCase());
  app.put<{ Params: { id: string }; Body: Buffer }>('/api/media/:id', { ...auth, bodyLimit: cfg.mediaMaxBytes }, async (req) => {
    const mime = (req.headers['content-type'] ?? '').split(';')[0];
    if (!isUuid(req.params.id) || !MIME.includes(mime) || !Buffer.isBuffer(req.body)) throw fail(400, 'That file type is not supported.');
    const f = mediaPath(req.user.userId, req.params.id);
    await mkdir(join(f, '..'), { recursive: true });
    await writeFile(`${f}.part`, req.body); await rename(`${f}.part`, f); // never a half-written file under the real name
    await db.query('INSERT INTO photos (user_id,id,mime,size,sha256) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (user_id,id) DO UPDATE SET mime=excluded.mime,size=excluded.size,sha256=excluded.sha256',
      [req.user.userId, req.params.id, mime, req.body.length, createHash('sha256').update(req.body).digest('hex')]);
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>('/api/media/:id', auth, async (req, reply) => {
    const m = isUuid(req.params.id) && (await db.query('SELECT mime,size FROM photos WHERE user_id=$1 AND id=$2', [req.user.userId, req.params.id])).rows[0];
    if (!m) throw fail(404, 'That file has not been uploaded yet.');
    return reply.type(m.mime).header('content-length', m.size).header('cache-control', 'private, max-age=31536000, immutable').send(createReadStream(mediaPath(req.user.userId, req.params.id)));
  });
  app.delete<{ Params: { id: string } }>('/api/media/:id', auth, async (req) => {
    if (!isUuid(req.params.id)) throw fail(404, 'No such file.');
    await db.query('DELETE FROM photos WHERE user_id=$1 AND id=$2', [req.user.userId, req.params.id]);
    await rm(mediaPath(req.user.userId, req.params.id), { force: true });
    return { ok: true };
  });

  app.post<{ Body: { url?: string } }>('/api/resolve', { ...auth, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    if (typeof req.body?.url !== 'string' || req.body.url.length > 4000) throw fail(400, 'Paste a map link.');
    return resolveLink(req.body.url, opts.fetch).catch(() => { throw fail(502, 'The map site did not answer.'); });
  });

  // ---- web app ----
  if (cfg.webDir) {
    await app.register(fastifyStatic, {
      root: cfg.webDir,
      setHeaders: (res, path) => { res.header('cache-control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'); },
    });
  }
  app.setNotFoundHandler((req, reply) => {
    if (cfg.webDir && req.method === 'GET' && !req.url.startsWith('/api/') && !/\.\w+(\?|$)/.test(req.url)) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'Not found.' });
  });
  return app;
}
