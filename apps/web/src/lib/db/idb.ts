import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { TrackPoint } from '@goto/shared';
import type { LocalDb, StoredRec } from './types.ts';

interface Schema extends DBSchema {
  records: { key: [string, string]; value: Omit<StoredRec, 'dirty'> & { dirty: 0 | 1 }; indexes: { dirty: number } };
  points: { key: [string, number]; value: TrackPoint & { trackId: string; synced: 0 | 1 }; indexes: { synced: [number, string] } };
  blobs: { key: string; value: { id: string; data: ArrayBuffer; mime: string; synced: 0 | 1 }; indexes: { synced: number } };
  kv: { key: string; value: unknown };
}

export async function openIdb(name = 'goto'): Promise<LocalDb> {
  const db: IDBPDatabase<Schema> = await openDB<Schema>(name, 1, {
    upgrade(d) {
      d.createObjectStore('records', { keyPath: ['type', 'id'] }).createIndex('dirty', 'dirty');
      d.createObjectStore('points', { keyPath: ['trackId', 't'] }).createIndex('synced', ['synced', 'trackId']);
      d.createObjectStore('blobs', { keyPath: 'id' }).createIndex('synced', 'synced');
      d.createObjectStore('kv');
    },
  });
  const range = (id: string) => IDBKeyRange.bound([id, -Infinity], [id, Infinity]);
  const strip = ({ trackId: _t, synced: _s, ...p }: TrackPoint & { trackId: string; synced: 0 | 1 }): TrackPoint => p;
  const rec = (r: Schema['records']['value']): StoredRec => ({ ...r, dirty: r.dirty === 1 });
  return {
    async all() { return (await db.getAll('records')).map(rec); },
    async put(recs) {
      const tx = db.transaction('records', 'readwrite');
      for (const r of recs) void tx.store.put({ ...r, dirty: r.dirty ? 1 : 0 });
      await tx.done;
    },
    async dirty(limit) { return (await db.getAllFromIndex('records', 'dirty', 1, limit)).map(rec); },
    async clean(recs) {
      const tx = db.transaction('records', 'readwrite');
      for (const r of recs) {
        const cur = await tx.store.get([r.type, r.id]);
        if (cur && cur.updatedAt === r.updatedAt) void tx.store.put({ ...cur, dirty: 0 });
      }
      await tx.done;
    },
    async addPoints(trackId, points, synced) {
      const tx = db.transaction('points', 'readwrite');
      for (const p of points) void tx.store.put({ ...p, trackId, synced: synced ? 1 : 0 });
      await tx.done;
    },
    async points(id) { return (await db.getAll('points', range(id))).map(strip); },
    pointCount: (id) => db.count('points', range(id)),
    async unsyncedPoints(limit) {
      const first = await db.getFromIndex('points', 'synced', IDBKeyRange.bound([0, ''], [0, '\uffff']));
      if (!first) return null;
      return { trackId: first.trackId, points: (await db.getAllFromIndex('points', 'synced', [0, first.trackId], limit)).map(strip) };
    },
    async pointsSynced(trackId, times) {
      const tx = db.transaction('points', 'readwrite');
      for (const t of times) { const p = await tx.store.get([trackId, t]); if (p) void tx.store.put({ ...p, synced: 1 }); }
      await tx.done;
    },
    deletePoints: (id) => db.delete('points', range(id)),
    async putBlob(id, blob, synced) { await db.put('blobs', { id, data: await blob.arrayBuffer(), mime: blob.type, synced: synced ? 1 : 0 }); },
    async getBlob(id) { const b = await db.get('blobs', id); return b ? new Blob([b.data], { type: b.mime }) : null; },
    deleteBlob: (id) => db.delete('blobs', id),
    unsyncedBlobs: () => db.getAllKeysFromIndex('blobs', 'synced', 0),
    async blobSynced(id) { const b = await db.get('blobs', id); if (b) await db.put('blobs', { ...b, synced: 1 }); },
    async pending() {
      return {
        records: await db.countFromIndex('records', 'dirty', 1),
        points: await db.countFromIndex('points', 'synced', IDBKeyRange.bound([0, ''], [0, '\uffff'])),
        blobs: await db.countFromIndex('blobs', 'synced', 0),
      };
    },
    async markAllDirty() {
      const tx = db.transaction(['records', 'points', 'blobs'], 'readwrite');
      for (let c = await tx.objectStore('records').openCursor(); c; c = await c.continue()) void c.update({ ...c.value, dirty: 1 });
      for (let c = await tx.objectStore('points').openCursor(); c; c = await c.continue()) void c.update({ ...c.value, synced: 0 });
      for (let c = await tx.objectStore('blobs').openCursor(); c; c = await c.continue()) void c.update({ ...c.value, synced: 0 });
      await tx.done;
    },
    async clear() { for (const s of ['records', 'points', 'blobs', 'kv'] as const) await db.clear(s); },
    async getKv<T>(k: string) { return (await db.get('kv', k)) as T | undefined; },
    async setKv(k, v) { if (v === undefined) await db.delete('kv', k); else await db.put('kv', v, k); },
  };
}
