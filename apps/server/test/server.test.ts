import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite, types } from '@electric-sql/pglite';
import { postgis } from '@electric-sql/pglite-postgis';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { createUser } from '../src/auth.ts';
import { migrate, pgDb, type Db } from '../src/db.ts';
import { allowed, resolveLink } from '../src/resolve.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
async function testDb(): Promise<Db> {
  if (process.env.TEST_DATABASE_URL) return pgDb(process.env.TEST_DATABASE_URL); // CI: the real PostgreSQL + PostGIS image
  const lite = await PGlite.create({ extensions: { postgis }, parsers: { [types.INT8]: Number } });
  return { query: (s, p) => lite.query(s, p as any[]) as any, tx: (fn) => lite.transaction((t) => fn({ query: (s, p) => t.query(s, p as any[]) as any })) as any, script: async (s) => { await lite.exec(s); }, close: () => lite.close() };
}

let db: Db, app: FastifyInstance, A: string, B: string, dataDir: string;
const names = { a: `anwar-${randomUUID().slice(0, 8)}`, b: `basil-${randomUUID().slice(0, 8)}` };
const call = async (method: any, url: string, token?: string, payload?: any, headers: any = {}) => {
  const r = await app.inject({ method, url, payload, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
  let body: any = r.rawPayload; try { body = r.json(); } catch { /* binary */ }
  return { status: r.statusCode, body, headers: r.headers };
};
const sync = async (t: string, changes: any[], since = 0) => (await call('POST', '/api/sync', t, { deviceId: 'd', since, changes })).body;
const poi = (o: any = {}) => ({ type: 'poi', id: randomUUID(), updatedAt: Date.now() - 1000, deleted: false, ...o, data: { name: 'Hotel XYZ', lat: 8.5241, lon: 76.9366, categoryIds: [], ...o.data } });

beforeAll(async () => {
  db = await testDb(); dataDir = await mkdtemp(join(tmpdir(), 'goto-'));
  const dir = join(import.meta.dirname, '../migrations');
  await migrate(db, dir); await migrate(db, dir); // second run must be a no-op
  await createUser(db, names.a, 'correct horse'); await createUser(db, names.b, 'battery staple');
  app = await buildApp(db, { port: 0, host: '', databaseUrl: '', dataDir, webDir: null, trustProxy: false, version: 'test', mediaMaxBytes: 1e6 });
  A = (await call('POST', '/api/login', undefined, { username: names.a.toUpperCase(), password: 'correct horse' })).body.token;
  B = (await call('POST', '/api/login', undefined, { username: names.b, password: 'battery staple' })).body.token;
}, 60000);
afterAll(async () => { await app?.close(); await db?.close(); });

describe('accounts', () => {
  it('refuses strangers', async () => {
    expect((await call('POST', '/api/login', undefined, { username: names.a, password: 'nope nope' })).status).toBe(401);
    for (const [m, u] of [['POST', '/api/sync'], ['POST', '/api/points'], ['GET', `/api/tracks/${randomUUID()}/points`], ['GET', `/api/media/${randomUUID()}`], ['POST', '/api/resolve'], ['GET', '/api/me']]) expect((await call(m, u, undefined, m === 'POST' ? {} : undefined)).status).toBe(401);
  });
  it('lets people ask for an account, which the owner approves', async () => {
    const name = `cara-${randomUUID().slice(0, 8)}`, pw = 'long enough'; await db.query('UPDATE users SET is_admin = (username=$1)', [names.a]);
    expect((await call('POST', '/api/register', undefined, { username: name, password: 'short' })).status).toBe(400);
    expect((await call('POST', '/api/register', undefined, { username: names.a, password: pw })).status).toBe(409);
    const r = await call('POST', '/api/register', undefined, { username: name, password: pw }), T = r.body.token; expect(r.body).toMatchObject({ username: name, waiting: true });
    const no = await call('POST', '/api/sync', T, { deviceId: 'd', since: 0, changes: [] }); expect(no.status).toBe(403); expect(no.body.code).toBe('waiting');
    expect((await call('GET', '/api/me', T)).body).toMatchObject({ status: 'waiting', admin: false }); expect((await call('GET', '/api/me', A)).body.requests).toBeGreaterThan(0);
    for (const t of [T, B]) for (const [m, u] of [['GET', '/api/people'], ['POST', `/api/people/${r.body.userId}`], ['POST', '/api/people/signups']]) expect((await call(m, u, t, m === 'POST' ? { action: 'approve', signups: 'open' } : undefined)).status).toBe(403); // nobody lets themselves in
    const list = (await call('GET', '/api/people', A)).body; expect(list.signups).toBe('approve'); expect(Object.keys(list.people[0]).sort()).toEqual(['admin', 'id', 'joined', 'seen', 'status', 'username']);
    expect((await call('POST', `/api/people/${r.body.userId}`, A, { action: 'approve' })).status).toBe(200);
    const p = poi(); expect((await sync(T, [p])).accepted).toHaveLength(1); expect((await sync(A, [])).changes.some((c: any) => c.id === p.id)).toBe(false); // the same session, and data of their own
    expect((await call('POST', `/api/people/${r.body.userId}`, A, { action: 'decline' })).status).toBe(404); // an account in use is never erased this way
    await call('POST', `/api/people/${r.body.userId}`, A, { action: 'block' }); expect((await call('POST', '/api/sync', T, { deviceId: 'd', since: 0, changes: [] })).body.code).toBe('blocked');
    const me = (await call('GET', '/api/me', A)).body.userId; expect((await call('POST', `/api/people/${me}`, A, { action: 'block' })).status).toBe(404); // the owner cannot be shut out
    await call('POST', '/api/people/signups', A, { signups: 'closed' }); expect((await call('POST', '/api/register', undefined, { username: `${name}2`, password: pw })).status).toBe(403); await call('POST', '/api/people/signups', A, { signups: 'approve' });
    let last = 0; for (let i = 0; i < 8; i++) last = (await call('POST', '/api/register', undefined, { username: 'x', password: 'short' })).status; expect(last).toBe(429); // slowed down
  });
  it('makes the first account the owner', async () => { const o = (await db.query('SELECT count(*) AS n FROM users WHERE is_admin')).rows[0]; expect(Number((o as any).n)).toBe(1); });
});

describe('record sync', () => {
  it('passes a change to a second device once', async () => {
    const p = poi(); const r1 = await sync(A, [p]);
    expect(r1.accepted).toEqual([`poi:${p.id}`]); expect(r1.changes.find((c: any) => c.id === p.id)).toBeUndefined();
    const r2 = await sync(A, []); expect(r2.changes.find((c: any) => c.id === p.id).data.name).toBe('Hotel XYZ');
    expect((await sync(A, [], r2.rev)).changes).toEqual([]);
  });
  it('treats a resent batch as already done', async () => {
    const p = poi(), a = await sync(A, [p]), b = await sync(A, [p]);
    expect(b.accepted).toHaveLength(1); expect(b.rev).toBe(a.rev);
  });
  it('keeps the newer edit and archives the older one', async () => {
    const now = Date.now(), p = poi({ updatedAt: now });
    await sync(A, [p]);
    const r = await sync(A, [{ ...p, updatedAt: now - 5000, data: { ...p.data, name: 'Old edit' } }]);
    expect(r.conflicts[0].data.name).toBe('Hotel XYZ');
    expect((await db.query('SELECT data FROM sync_conflicts WHERE id=$1', [p.id])).rows[0].data.name).toBe('Old edit');
  });
  it('caps clocks that run ahead', async () => {
    const p = poi({ updatedAt: Date.now() + 1e10 }); await sync(A, [p]);
    expect((await db.query('SELECT updated_at FROM sync_records WHERE id=$1', [p.id])).rows[0].updated_at).toBeLessThan(Date.now() + 6 * 60000);
  });
  it('rejects a bad record without losing the good ones', async () => {
    const good = poi({ data: { name: 'nul\u0000led' } }), r = await sync(A, [poi({ data: { lat: 99 } }), { type: 'x' }, good]);
    expect(r.rejected).toHaveLength(2); expect(r.accepted).toEqual([`poi:${good.id}`]);
  });
  it('stores one place in several folders without copying it', async () => {
    const c1 = randomUUID(), c2 = randomUUID(), p = poi({ data: { categoryIds: [c1, c2, c1] } });
    await sync(A, [{ type: 'category', id: c1, updatedAt: Date.now(), deleted: false, data: { name: 'Hotels', parentId: null, order: 1 } }, p]);
    expect((await db.query('SELECT count(*)::int n FROM pois WHERE id=$1', [p.id])).rows[0].n).toBe(1);
    expect((await db.query('SELECT count(*)::int n FROM collection_pois WHERE poi_id=$1', [p.id])).rows[0].n).toBe(2);
  });
  it('pages through a large history', async () => {
    const batch = Array.from({ length: 700 }, () => poi()); await sync(B, batch); await sync(B, batch.map((p) => ({ ...p, id: randomUUID() })));
    let since = 0, n = 0, r: any; do { r = await sync(B, [], since); n += r.changes.length; since = r.rev; } while (r.more);
    expect(n).toBe(1400);
  }, 60000);
  it('keeps accounts apart', async () => {
    const p = poi(); await sync(A, [p]);
    expect((await sync(B, [], 1400)).changes).toEqual([]);
    await sync(B, [{ ...p, updatedAt: Date.now(), data: { ...p.data, name: 'Hijack' } }]);
    expect((await sync(A, [])).changes.find((c: any) => c.id === p.id).data.name).toBe('Hotel XYZ');
  });
});

describe('GPS archive', () => {
  const id = randomUUID(), t0 = Date.parse('2026-12-20T04:00:00.123Z');
  const pts = Array.from({ length: 50 }, (_, i) => [t0 + i * 1000, 8.5 + i / 10000, 76.9, 12.5, 90, 4, null]);
  it('stores points once, exactly', async () => {
    await sync(A, [{ type: 'track', id, updatedAt: Date.now(), deleted: false, data: { startedAt: t0, endedAt: t0 + 49000, tzOffset: 330, distance: 500 } }]);
    await call('POST', '/api/points', A, { trackId: id, points: pts.slice(0, 30) });
    await call('POST', '/api/points', A, { trackId: id, points: pts });
    const r = await call('GET', `/api/tracks/${id}/points`, A);
    expect(r.body.points).toEqual(pts);
    expect((await call('GET', `/api/tracks/${id}/points?after=${pts[47][0]}`, A)).body.points).toHaveLength(2);
    expect((await call('GET', `/api/tracks/${id}/points?after=-1e15`, A)).body.points).toHaveLength(50);
    expect((await call('GET', `/api/tracks/${id}/points`, B)).body.points).toEqual([]);
  });
  it('links stops to places as visits', async () => {
    const p = poi({ data: { lat: 9.1, lon: 76.1 } });
    const s = (lat: number) => ({ type: 'stop', id: randomUUID(), updatedAt: Date.now(), deleted: false, data: { trackId: id, lat, lon: 76.1, arriveAt: t0, departAt: null, tzOffset: 330 } });
    await sync(A, [p, s(9.1005), s(9.2)]);
    expect((await db.query('SELECT * FROM poi_visits WHERE poi_id=$1', [p.id])).rows).toHaveLength(1);
  });
  it('erases a deleted journey and ignores late points for it', async () => {
    await sync(A, [{ type: 'track', id, updatedAt: Date.now() + 10, deleted: true, data: {} }]);
    expect((await call('POST', '/api/points', A, { trackId: id, points: pts })).body.gone).toBe(true);
    expect((await call('GET', `/api/tracks/${id}/points`, A)).body.points).toEqual([]);
  });
});

describe('media', () => {
  it('stores a photo privately', async () => {
    const id = randomUUID(), jpg = Buffer.from([0xff, 0xd8, 1, 2, 3]);
    expect((await call('PUT', `/api/media/${id}`, A, jpg, { 'content-type': 'image/jpeg' })).status).toBe(200);
    expect(Buffer.compare((await call('GET', `/api/media/${id}`, A)).body, jpg)).toBe(0);
    expect((await call('GET', `/api/media/${id}`, B)).status).toBe(404);
    expect((await call('PUT', `/api/media/${id}`, A, '<script>', { 'content-type': 'text/html' })).status).toBeGreaterThanOrEqual(400);
    await call('DELETE', `/api/media/${id}`, A); expect((await call('GET', `/api/media/${id}`, A)).status).toBe(404);
  });
});

describe('link resolution', () => {
  const site = (map: Record<string, [number, string]>) => (async (u: URL) => { const [s, x] = map[u.href] ?? [404, '']; return new Response(s === 200 ? x : null, { status: s, headers: s >= 300 && s < 400 ? { location: x } : {} }); }) as unknown as typeof fetch;
  it('only talks to map sites', () => {
    for (const u of ['http://127.0.0.1/', 'https://goo.gl.evil.com/x', 'https://maps.app.goo.gl:8080/x', 'https://a:b@goo.gl/x', 'file:///etc/passwd', 'https://192.168.10.251/']) expect(allowed(u)).toBeNull();
    expect(allowed('https://maps.app.goo.gl/x')).not.toBeNull();
  });
  it('follows redirects to the pin', async () => {
    const r = await resolveLink('https://maps.app.goo.gl/a', site({ 'https://maps.app.goo.gl/a': [302, 'https://www.google.com/maps/place/Bern/@1,2,3z/data=!3d46.948!4d7.4474'] }));
    expect(r).toMatchObject({ kind: 'coords', lat: 46.948, lon: 7.4474, name: 'Bern' });
  });
  it('refuses to be redirected inside the network', async () => {
    expect(await resolveLink('https://maps.app.goo.gl/a', site({ 'https://maps.app.goo.gl/a': [302, 'http://169.254.169.254/latest'] }))).toEqual({ kind: 'none' });
  });
  it('falls back to the page and says it is approximate', async () => {
    const r = await resolveLink('https://maps.app.goo.gl/a', site({ 'https://maps.app.goo.gl/a': [302, 'https://www.google.com/maps/place/Bern/data=!4m2'], 'https://www.google.com/maps/place/Bern/data=!4m2': [200, '<meta content="https://maps.google.com/maps/api/staticmap?center=46.94%2C7.44&amp;zoom=1">'] }));
    expect(r).toMatchObject({ kind: 'coords', lat: 46.94, approximate: true, name: 'Bern' });
  });
});

describe('leaving', () => {
  it('deletes the account and everything in it', async () => {
    expect((await call('POST', '/api/account/delete', B, { password: 'wrong' })).status).toBe(403);
    expect((await call('POST', '/api/account/delete', B, { password: 'battery staple' })).status).toBe(200);
    expect((await call('GET', '/api/me', B)).status).toBe(401);
    expect((await db.query('SELECT count(*)::int n FROM users WHERE username=$1', [names.b])).rows[0].n).toBe(0);
    expect(await readdir(dataDir)).toEqual(['media']);
  });
});
