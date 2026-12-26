import { importFile, poisToCsv, recKey, toGeoJson, toGpx, toKml, tracksToCsv, haversine, emptyTrackStats, processTrack, dayKey, type Category, type ExportData, type Poi, type Rec, type Track, type TrackPoint, type Trip } from '@goto/shared';
import { db, type StoredRec } from './db/index.ts';
import { isNative, native } from './native.ts';
import { trackPoints } from './sync.ts';
import { applyRemote, newPoi, saveMany, settings, useData, type Change } from '../store/data.ts';

export type Format = 'gpx' | 'kml' | 'geojson' | 'csv';
const MIME: Record<Format | 'json', string> = { gpx: 'application/gpx+xml', kml: 'application/vnd.google-earth.kml+xml', geojson: 'application/geo+json', csv: 'text/csv', json: 'application/json' };
export const safeName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'GoTo';

export async function deliver(name: string, mime: string, text: string): Promise<void> {
  if (isNative) return native.shareFile({ name, mime, text });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

export function folderPath(id: string, cats: Record<string, Category>): string {
  const out: string[] = [];
  for (let c = cats[id], i = 0; c && i < 20; c = cats[c.parentId ?? ''], i++) out.unshift(c.name);
  return out.join(' / ');
}
const withFolder = (p: Poi) => ({ ...p, folder: p.categoryIds[0] ? folderPath(p.categoryIds[0], useData.getState().category) || undefined : undefined });

export async function exportPlaces(pois: Poi[], f: Format, name: string) {
  const list = pois.map(withFolder);
  await deliver(`${safeName(name)}.${f}`, MIME[f], f === 'csv' ? poisToCsv(list) : write(f, { pois: list }));
}
export const exportTrip = (t: Trip, f: 'gpx' | 'kml') => deliver(`${safeName(t.name)}.${f}`, MIME[f], write(f, { trips: [t] }));
export async function exportTracks(tracks: Track[], f: Format, name: string) {
  const list = [];
  for (const t of tracks) list.push({ name: t.name ?? `Journey ${dayKey(t.startedAt, t.tzOffset)}`, points: await trackPoints(t.id) });
  await deliver(`${safeName(name)}.${f}`, MIME[f], f === 'csv' ? tracksToCsv(list) : write(f, { tracks: list }));
}
const write = (f: Exclude<Format, 'csv'>, d: ExportData) => ({ gpx: toGpx, kml: toKml, geojson: toGeoJson })[f](d);

// ---- complete backup ----
interface Backup { app: 'GoTo'; version: 1; createdAt: number; records: Rec[]; points: Record<string, TrackPoint[]> }
export async function makeBackup(): Promise<{ text: string; missing: number }> {
  const points: Backup['points'] = {}; let missing = 0;
  for (const t of Object.values(useData.getState().track)) { points[t.id] = await trackPoints(t.id).catch(() => []); if (points[t.id].length < t.pointCount) missing++; }
  const records = (await db().all()).filter((r) => !r.deleted).map(({ dirty: _d, ...r }) => (r.type === 'settings' ? { ...r, data: { ...(r.data as object), keys: undefined } } : r)); // no API keys in a file that may be passed on
  return { text: JSON.stringify({ app: 'GoTo', version: 1, createdAt: Date.now(), records, points } satisfies Backup), missing };
}
/** Adds what a backup has and this device lacks. Never overwrites something newer. */
export async function restoreBackup(text: string): Promise<{ restored: number; journeys: number }> {
  let b: Backup;
  try { b = JSON.parse(text); } catch { throw new Error('This file is not a GoTo backup.'); }
  if (b?.app !== 'GoTo' || !Array.isArray(b.records)) throw new Error('This file is not a GoTo backup.');
  const have = new Map((await db().all()).map((r) => [recKey(r), r]));
  const add: StoredRec[] = b.records.filter((r) => { const h = have.get(recKey(r)); return !h || h.deleted || h.updatedAt < r.updatedAt; }).map((r) => {
    const h = have.get(recKey(r));
    return { ...r, dirty: true, updatedAt: h?.deleted ? Math.max(Date.now(), h.updatedAt + 1) : r.updatedAt };
  });
  await applyRemote(add, true);
  await db().put(add); // still to be uploaded
  let journeys = 0;
  for (const [id, pts] of Object.entries(b.points ?? {})) if (useData.getState().track[id] && await db().pointCount(id) < pts.length) { await db().addPoints(id, pts, false); journeys++; }
  return { restored: add.length, journeys };
}

// ---- import from other apps ----
export async function importInto(file: File, into: string | null): Promise<{ places: number; duplicates: number; journeys: number; trips: number; skipped: number }> {
  if (/\.kmz$/i.test(file.name)) throw new Error('KMZ files are zipped. Unzip it and import the .kml inside.');
  const r = importFile(file.name, await file.text());
  const s = useData.getState(), changes: Change[] = [], have = Object.values(s.poi), cats = { ...s.category };
  const folder = (path?: string): string | null => {
    let parent = into;
    for (const name of path?.split(' / ') ?? []) {
      const hit = Object.values(cats).find((c) => c.parentId === parent && c.name.toLowerCase() === name.toLowerCase());
      if (hit) parent = hit.id;
      else { const c: Category = { id: crypto.randomUUID(), name, parentId: parent, order: Date.now() }; cats[c.id] = c; changes.push({ type: 'category', data: c }); parent = c.id; }
    }
    return parent;
  };
  let places = 0, duplicates = 0, journeys = 0;
  for (const { folder: f, ...p } of r.places) {
    if (have.some((h) => haversine(h, p) < 15 && (!p.name || h.name === p.name))) { duplicates++; continue; }
    const cat = folder(f), poi = newPoi({ ...p, name: p.name ?? 'Imported place', tags: p.tags ?? [], source: 'import', categoryIds: cat ? [cat] : [] });
    have.push(poi); changes.push({ type: 'poi', data: poi }); places++;
  }
  for (const t of r.routes) if (t.stops.length > 1) changes.push({ type: 'trip', data: { id: crypto.randomUUID(), name: t.name ?? file.name.replace(/\.\w+$/, ''), createdAt: Date.now(), stops: t.stops.map((x) => ({ id: crypto.randomUUID(), lat: x.lat, lon: x.lon, name: x.name ?? 'Stop' })) } });
  for (const t of r.tracks) {
    const first = t.points[0], dup = Object.values(s.track).some((k) => Math.abs(k.startedAt - first.t) < 1000 && k.pointCount === t.points.length);
    if (dup) { duplicates++; continue; }
    const base: Track = { id: crypto.randomUUID(), name: t.name, startedAt: first.t, endedAt: t.points.at(-1)!.t, tzOffset: -new Date(first.t).getTimezoneOffset(), status: 'raw', source: 'import', ...emptyTrackStats };
    const done = processTrack(base, t.points, settings().stopMinutes * 60000);
    await db().addPoints(base.id, t.points, false);
    changes.push({ type: 'track', data: done.track }, ...done.stops.map((x): Change => ({ type: 'stop', data: x }))); journeys++;
  }
  if (changes.length) await saveMany(changes);
  return { places, duplicates, journeys, trips: r.routes.length, skipped: r.skipped };
}

/** Photos are shrunk before storing: sharp on a phone, a fraction of the size. */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 1920 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); img.close();
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('That photo could not be read.'))), 'image/jpeg', 0.85));
}
