import type { EntityType, TrackPoint } from '@goto/shared';
import { native, type GotoNative } from '../native.ts';
import type { LocalDb, StoredRec } from './types.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Android storage. The tables are created by GotoDb.java and shared with the recording service, which writes
 * points and journeys even while this page is not running.
 */
export function openSqlite(n: GotoNative = native): LocalDb {
  const q = async (sql: string, args: unknown[] = []) => (await n.dbQuery({ sql, args })).rows as any[];
  const run = async (statements: { sql: string; args?: unknown[] }[]) => {
    for (let i = 0; i < statements.length; i += 400) await n.dbExec({ statements: statements.slice(i, i + 400) });
  };
  const rec = (r: any): StoredRec => ({ type: r.type as EntityType, id: r.id, updatedAt: r.updatedAt, deleted: r.deleted === 1, dirty: r.dirty === 1, data: JSON.parse(r.data) });
  const pt = (r: any): TrackPoint => ({ t: r.t, lat: r.lat, lon: r.lon, speed: r.speed, heading: r.heading, acc: r.acc, alt: r.alt });
  const pages = async (sql: string, args: unknown[], size: number) => {
    const out: any[] = [];
    for (let off = 0; ; off += size) { const p = await q(`${sql} LIMIT ${size} OFFSET ${off}`, args); out.push(...p); if (p.length < size) return out; }
  };
  const count = async (sql: string) => Number((await q(sql))[0].n);
  const toB64 = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => no(r.error); r.readAsDataURL(b); });
  return {
    async all() { return (await pages('SELECT * FROM records ORDER BY type, id', [], 1000)).map(rec); },
    put: (recs) => run(recs.map((r) => ({ sql: 'INSERT OR REPLACE INTO records (type,id,updatedAt,deleted,dirty,data) VALUES (?,?,?,?,?,?)', args: [r.type, r.id, r.updatedAt, r.deleted ? 1 : 0, r.dirty ? 1 : 0, JSON.stringify(r.data ?? {})] }))),
    async dirty(limit) { return (await q('SELECT * FROM records WHERE dirty=1 LIMIT ?', [limit])).map(rec); },
    clean: (recs) => run(recs.map((r) => ({ sql: 'UPDATE records SET dirty=0 WHERE type=? AND id=? AND updatedAt=?', args: [r.type, r.id, r.updatedAt] }))),
    addPoints: (id, ps, synced) => run(ps.map((p) => ({ sql: 'INSERT OR IGNORE INTO points (trackId,t,lat,lon,speed,heading,acc,alt,synced) VALUES (?,?,?,?,?,?,?,?,?)', args: [id, p.t, p.lat, p.lon, p.speed, p.heading, p.acc, p.alt, synced ? 1 : 0] }))),
    async points(id) { return (await pages('SELECT * FROM points WHERE trackId=? ORDER BY t', [id], 5000)).map(pt); },
    async pointCount(id) { return Number((await q('SELECT count(*) n FROM points WHERE trackId=?', [id]))[0].n); },
    async unsyncedPoints(limit) {
      const f = (await q('SELECT trackId FROM points WHERE synced=0 LIMIT 1'))[0];
      return f ? { trackId: f.trackId, points: (await q('SELECT * FROM points WHERE synced=0 AND trackId=? ORDER BY t LIMIT ?', [f.trackId, limit])).map(pt) } : null;
    },
    pointsSynced: (id, times) => run(times.map((t) => ({ sql: 'UPDATE points SET synced=1 WHERE trackId=? AND t=?', args: [id, t] }))),
    deletePoints: (id) => run([{ sql: 'DELETE FROM points WHERE trackId=?', args: [id] }]),
    async putBlob(id, blob, synced) {
      await n.mediaWrite({ id, base64: await toB64(blob) });
      await run([{ sql: 'INSERT OR REPLACE INTO blobs (id,mime,synced) VALUES (?,?,?)', args: [id, blob.type, synced ? 1 : 0] }]);
    },
    async getBlob(id) {
      const m = (await q('SELECT mime FROM blobs WHERE id=?', [id]))[0];
      const b = m && (await n.mediaRead({ id })).base64;
      return b ? new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], { type: m.mime }) : null;
    },
    async deleteBlob(id) { await n.mediaDelete({ id }); await run([{ sql: 'DELETE FROM blobs WHERE id=?', args: [id] }]); },
    async unsyncedBlobs() { return (await q('SELECT id FROM blobs WHERE synced=0')).map((r) => r.id); },
    blobSynced: (id) => run([{ sql: 'UPDATE blobs SET synced=1 WHERE id=?', args: [id] }]),
    async pending() {
      return { records: await count('SELECT count(*) n FROM records WHERE dirty=1'), points: await count('SELECT count(*) n FROM points WHERE synced=0'), blobs: await count('SELECT count(*) n FROM blobs WHERE synced=0') };
    },
    markAllDirty: () => run([{ sql: 'UPDATE records SET dirty=1' }, { sql: 'UPDATE points SET synced=0' }, { sql: 'UPDATE blobs SET synced=0' }]),
    async clear() {
      for (const b of await q('SELECT id FROM blobs')) await n.mediaDelete({ id: b.id });
      await run(['records', 'points', 'blobs', 'kv'].map((t) => ({ sql: `DELETE FROM ${t}` })));
    },
    async getKv<T>(k: string) { const r = (await q('SELECT v FROM kv WHERE k=?', [k]))[0]; return r ? (JSON.parse(r.v) as T) : undefined; },
    setKv: (k, v) => run([v === undefined ? { sql: 'DELETE FROM kv WHERE k=?', args: [k] } : { sql: 'INSERT OR REPLACE INTO kv (k,v) VALUES (?,?)', args: [k, JSON.stringify(v)] }]),
  };
}
