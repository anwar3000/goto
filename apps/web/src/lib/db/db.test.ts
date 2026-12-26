import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { TrackPoint } from '@goto/shared';
import type { GotoNative } from '../native.ts';
import { openIdb } from './idb.ts';
import { openSqlite } from './sqlite.ts';
import type { LocalDb, StoredRec } from './types.ts';

/** The Android adapter, on real SQLite with the tables copied out of GotoDb.java, so the two cannot drift apart. */
function phone(): GotoNative {
  const d = new DatabaseSync(':memory:'), java = readFileSync(new URL('../../../android/app/src/main/java/cc/thepetals/gotoapp/GotoDb.java', import.meta.url), 'utf8'), files = new Map<string, string>();
  const ddl = [...java.matchAll(/execSQL\("(CREATE [^"]+)"\)/g)].map((m) => m[1]);
  expect(ddl.length).toBeGreaterThan(4); ddl.forEach((s) => d.exec(s));
  const n: Partial<GotoNative> = {
    async dbExec({ statements }) { d.exec('BEGIN'); for (const s of statements) d.prepare(s.sql).run(...((s.args ?? []) as never[])); d.exec('COMMIT'); },
    async dbQuery({ sql, args }) { return { rows: d.prepare(sql).all(...((args ?? []) as never[])) as never }; },
    async mediaWrite({ id, base64 }) { files.set(id, base64); }, async mediaRead({ id }) { return { base64: files.get(id) ?? null }; }, async mediaDelete({ id }) { files.delete(id); },
  };
  return n as GotoNative;
}
globalThis.FileReader ??= class { result = ''; onload = () => {}; onerror = () => {}; readAsDataURL(b: Blob) { void b.arrayBuffer().then((x) => { this.result = `data:;base64,${Buffer.from(x).toString('base64')}`; this.onload(); }); } } as never;

const rec = (o: Partial<StoredRec> = {}): StoredRec => ({ type: 'poi', id: 'a', updatedAt: 5, deleted: false, dirty: true, data: { name: 'Café "x"', lat: 8.123456789 }, ...o });
const pt = (t: number): TrackPoint => ({ t, lat: 8.5, lon: 76.9, speed: null, heading: 12.5, acc: 4, alt: null });
let n = 0;
describe.each([['IndexedDB (web)', () => openIdb(`t${n++}`)], ['SQLite (Android)', async () => openSqlite(phone())]] as [string, () => Promise<LocalDb>][])('%s', (_name, open) => {
  it('keeps records exactly and replaces by key', async () => {
    const d = await open(); await d.put([rec(), rec({ type: 'trip' })]); await d.put([rec({ updatedAt: 6 })]);
    expect((await d.all()).sort((a, b) => a.type.localeCompare(b.type))).toEqual([rec({ updatedAt: 6 }), rec({ type: 'trip' })]);
  });
  it('does not mark a record uploaded if it changed during the upload', async () => {
    const d = await open(); await d.put([rec(), rec({ id: 'b' })]); await d.put([rec({ updatedAt: 9 })]);
    await d.clean([{ type: 'poi', id: 'a', updatedAt: 5 }, { type: 'poi', id: 'b', updatedAt: 5 }]);
    expect((await d.dirty(10)).map((r) => r.id)).toEqual(['a']);
  });
  it('uploads points in resumable batches', async () => {
    const d = await open(), all = Array.from({ length: 25 }, (_, i) => pt(1e12 + i * 1000)); await d.addPoints('T', [...all].reverse(), false); await d.addPoints('U', [pt(1)], true);
    expect(await d.points('T')).toEqual(all); expect(await d.pointCount('T')).toBe(25);
    const b = (await d.unsyncedPoints(10))!; expect(b.points).toEqual(all.slice(0, 10)); await d.pointsSynced('T', b.points.map((p) => p.t));
    expect((await d.unsyncedPoints(10))!.points[0].t).toBe(all[10].t); expect((await d.pending()).points).toBe(15);
    await d.deletePoints('T'); expect(await d.pointCount('T')).toBe(0); expect(await d.unsyncedPoints(5)).toBeNull(); expect(await d.pointCount('U')).toBe(1);
  });
  it('keeps files, settings and the upload queue', async () => {
    const d = await open(); await d.putBlob('m', new Blob([new Uint8Array([1, 2, 255])], { type: 'image/jpeg' }), false);
    const b = (await d.getBlob('m'))!; expect(b.type).toBe('image/jpeg'); expect([...new Uint8Array(await b.arrayBuffer())]).toEqual([1, 2, 255]);
    expect(await d.unsyncedBlobs()).toEqual(['m']); await d.blobSynced('m'); expect(await d.unsyncedBlobs()).toEqual([]);
    await d.setKv('k', { a: 1 }); expect(await d.getKv('k')).toEqual({ a: 1 }); await d.setKv('k', undefined); expect(await d.getKv('k')).toBeUndefined();
    await d.markAllDirty(); expect(await d.unsyncedBlobs()).toEqual(['m']); await d.clear(); expect(await d.all()).toEqual([]); expect(await d.getBlob('m')).toBeNull();
  });
});
