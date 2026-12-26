import type { Query } from './db.ts';
import { ENTITY_TYPES, recKey, validCoords } from '@goto/shared';
import type { PackedPoint, Rec, SyncRequest, SyncResponse } from '@goto/shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID.test(s);
const uuidOr = (s: unknown) => (isUuid(s) ? s : null);
const PAGE = 1000;
const time = (ms: unknown) => (typeof ms === 'number' && Math.abs(ms) < 8.64e15 ? new Date(ms) : null);
/** PostgreSQL text cannot hold NUL. */
const scrub = (v: unknown): any => JSON.parse(JSON.stringify(v ?? {}).replace(/\\u0000/g, ''));

/** Why a record cannot be stored, or null when it is fine. */
export function problem(r: Rec): string | null {
  if (!r || typeof r !== 'object' || !ENTITY_TYPES.includes(r.type)) return 'unknown record type';
  if (r.type === 'settings' ? r.id !== 'settings' : !isUuid(r.id)) return 'bad id';
  if (!Number.isSafeInteger(r.updatedAt) || r.updatedAt <= 0) return 'bad timestamp';
  if (r.deleted) return null;
  const d = r.data as any;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return 'no data';
  if (['poi', 'stop', 'nav'].includes(r.type) && !(typeof d.lat === 'number' && typeof d.lon === 'number' && validCoords(d.lat, d.lon))) return 'bad coordinates';
  if (['poi', 'category', 'trip', 'nav'].includes(r.type) && typeof d.name !== 'string') return 'no name';
  if (r.type === 'track' && !time(d.startedAt)) return 'no start time';
  if (r.type === 'stop' && (!time(d.arriveAt) || !isUuid(d.trackId))) return 'incomplete stop';
  if (r.type === 'nav' && !time(d.startedAt)) return 'no start time';
  if (r.type === 'trip' && !(Array.isArray(d.stops) && d.stops.every((s: any) => s && validCoords(s.lat, s.lon)))) return 'bad stops';
  return null;
}

const TABLE: Partial<Record<Rec['type'], string>> = { poi: 'pois', category: 'categories', trip: 'trips', track: 'gps_tracks', stop: 'detected_stops', nav: 'navigation_history' };

/** Keeps the typed tables in step with the master record. */
async function project(q: Query, u: string, r: Rec): Promise<void> {
  const d = r.data as any, P = (n: number) => `ST_SetSRID(ST_MakePoint($${n},$${n + 1}),4326)::geography`;
  if (r.type === 'settings') {
    if (!r.deleted) await q.query('INSERT INTO user_settings VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET data = excluded.data', [u, JSON.stringify(d)]);
    return;
  }
  const table = TABLE[r.type];
  if (!table) return;
  await q.query(`DELETE FROM ${table} WHERE user_id=$1 AND id=$2`, [u, r.id]);
  if (r.deleted) {
    if (r.type === 'track') await q.query('DELETE FROM gps_track_points WHERE user_id=$1 AND track_id=$2', [u, r.id]);
    return;
  }
  switch (r.type) {
    case 'category':
      await q.query('INSERT INTO categories VALUES ($1,$2,$3,$4,$5)', [u, r.id, d.name, uuidOr(d.parentId), Number(d.order) || 0]); break;
    case 'poi': {
      await q.query(`INSERT INTO pois VALUES ($1,$2,$3,${P(4)},$6,$7,$8,$9)`, [u, r.id, d.name, d.lon, d.lat, d.country ?? null, d.city ?? null, !!d.favorite, time(d.createdAt)]);
      const cats = [...new Set((Array.isArray(d.categoryIds) ? d.categoryIds : []).filter(isUuid))];
      if (cats.length) await q.query('INSERT INTO collection_pois SELECT $1, c, $2 FROM unnest($3::uuid[]) c', [u, r.id, cats]);
      break;
    }
    case 'trip':
      await q.query('INSERT INTO trips VALUES ($1,$2,$3,$4)', [u, r.id, d.name, time(d.createdAt)]);
      for (const [i, s] of d.stops.entries()) await q.query(`INSERT INTO trip_stops VALUES ($1,$2,$3,$4,$5,${P(6)})`, [u, r.id, i, uuidOr(s.poiId), String(s.name ?? ''), s.lon, s.lat]);
      break;
    case 'track':
      await q.query('INSERT INTO gps_tracks VALUES ($1,$2,$3,$4,$5,$6,$7)', [u, r.id, d.name ?? null, time(d.startedAt), time(d.endedAt), Math.trunc(d.tzOffset) || 0, Number(d.distance) || 0]); break;
    case 'stop':
      await q.query(`INSERT INTO detected_stops VALUES ($1,$2,$3,$4,${P(5)},$7,$8,$9,$10)`, [u, r.id, d.trackId, uuidOr(d.poiId), d.lon, d.lat, time(d.arriveAt), time(d.departAt), d.name ?? null, d.address ?? null]); break;
    case 'nav':
      await q.query(`INSERT INTO navigation_history VALUES ($1,$2,$3,$4,${P(5)},$7)`, [u, r.id, uuidOr(d.poiId), d.name, d.lon, d.lat, time(d.startedAt)]); break;
  }
}

const toRec = (r: any): Rec => ({ type: r.type, id: r.id, updatedAt: r.updated_at, deleted: r.deleted, data: r.data });

export async function syncRecords(q: Query, userId: string, req: SyncRequest): Promise<SyncResponse & { rejected: { key: string; reason: string }[] }> {
  const accepted: string[] = [], conflicts: Rec[] = [], rejected: { key: string; reason: string }[] = [];
  const own = new Set<number>();
  // Locks this user's row: two devices syncing at once take turns, in revision order.
  let rev: number = (await q.query('SELECT sync_rev FROM users WHERE id=$1 FOR UPDATE', [userId])).rows[0].sync_rev;
  const ceiling = Date.now() + 5 * 60000;
  for (const raw of req.changes) {
    const why = problem(raw);
    if (why) { rejected.push({ key: recKey(raw ?? { type: '?', id: '?' }), reason: why }); continue; }
    // A device with a clock set to next year must not win every conflict until then.
    const r: Rec = { type: raw.type, id: raw.id.toLowerCase(), deleted: !!raw.deleted, data: scrub(raw.data), updatedAt: Math.min(raw.updatedAt, ceiling) };
    const cur = (await q.query('SELECT * FROM sync_records WHERE user_id=$1 AND type=$2 AND id=$3', [userId, r.type, r.id])).rows[0];
    if (cur && cur.updated_at === r.updatedAt) { accepted.push(recKey(raw)); continue; }
    if (cur && cur.updated_at > r.updatedAt) {
      await q.query('INSERT INTO sync_conflicts (user_id,type,id,data,updated_at,device_id) VALUES ($1,$2,$3,$4,$5,$6)', [userId, r.type, r.id, JSON.stringify(r.data), r.updatedAt, req.deviceId]);
      conflicts.push(toRec(cur)); accepted.push(recKey(raw)); continue;
    }
    rev++; own.add(rev);
    await q.query(
      `INSERT INTO sync_records (user_id,type,id,data,updated_at,deleted,rev,device_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (user_id,type,id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at, deleted=excluded.deleted, rev=excluded.rev, device_id=excluded.device_id`,
      [userId, r.type, r.id, JSON.stringify(r.data), r.updatedAt, r.deleted, rev, req.deviceId]);
    await project(q, userId, r);
    accepted.push(recKey(raw));
  }
  if (own.size) await q.query('UPDATE users SET sync_rev=$2 WHERE id=$1', [userId, rev]);
  const rows = (await q.query('SELECT * FROM sync_records WHERE user_id=$1 AND rev>$2 ORDER BY rev LIMIT $3', [userId, req.since, PAGE + 1])).rows;
  const page = rows.slice(0, PAGE), more = rows.length > PAGE;
  return { rev: more ? page.at(-1).rev : rev, more, accepted, conflicts, rejected, changes: page.filter((r) => !own.has(r.rev)).map(toRec) };
}

const goodPoint = (p: any): p is PackedPoint => Array.isArray(p) && Number.isSafeInteger(p[0]) && !!time(p[0]) && typeof p[1] === 'number' && typeof p[2] === 'number' && validCoords(p[1], p[2]);
const real = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e30 ? v : null);

/** Stores a batch of points. Sending the same batch twice changes nothing. */
export async function storePoints(q: Query, userId: string, trackId: string, points: PackedPoint[]): Promise<{ stored: number; gone: boolean }> {
  const t = (await q.query('SELECT deleted FROM sync_records WHERE user_id=$1 AND type=$2 AND id=$3', [userId, 'track', trackId])).rows[0];
  if (t?.deleted) return { stored: 0, gone: true };
  const ps = points.filter(goodPoint);
  if (ps.length) await q.query(
    `INSERT INTO gps_track_points
     SELECT $1, $2, to_timestamp(t/1000.0), ST_SetSRID(ST_MakePoint(lon,lat),4326)::geography, sp, hd, ac, al
     FROM unnest($3::float8[],$4::float8[],$5::float8[],$6::float4[],$7::float4[],$8::float4[],$9::float4[]) AS x(t,lat,lon,sp,hd,ac,al)
     ON CONFLICT DO NOTHING`,
    [userId, trackId, ps.map((p) => p[0]), ps.map((p) => p[1]), ps.map((p) => p[2]), ...[3, 4, 5, 6].map((i) => ps.map((p) => real(p[i])))]);
  return { stored: ps.length, gone: false };
}

export async function loadPoints(q: Query, userId: string, trackId: string, after: number, limit = 10000): Promise<PackedPoint[]> {
  const { rows } = await q.query(
    `SELECT round(extract(epoch FROM t)*1000)::float8 AS t, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lon, speed, heading, accuracy, altitude
     FROM gps_track_points WHERE user_id=$1 AND track_id=$2 AND t > to_timestamp($3::float8/1000.0) ORDER BY t LIMIT $4`, [userId, trackId, after, limit]);
  return rows.map((r: any) => [r.t, r.lat, r.lon, r.speed, r.heading, r.accuracy, r.altitude]);
}
