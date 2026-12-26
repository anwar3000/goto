import { create } from 'zustand';
import { DEFAULT_SETTINGS, nextStamp, recKey, remoteWins, stableId } from '@goto/shared';
import type { Category, EntityMap, EntityType, Poi, Rec, Settings } from '@goto/shared';
import { db, type StoredRec } from '../lib/db/index.ts';

type Tables = { [K in EntityType]: Record<string, EntityMap[K]> };
const empty = (): Tables => ({ poi: {}, category: {}, trip: {}, track: {}, stop: {}, media: {}, nav: {}, settings: {} });

interface DataState extends Tables { ready: boolean }
export const useData = create<DataState>(() => ({ ...empty(), ready: false }));

/** Clock and upload state of every record, kept outside React because nothing draws it. */
const meta = new Map<string, { updatedAt: number; dirty: boolean }>();
let onChange: () => void = () => {};
export const onLocalChange = (f: () => void) => { onChange = f; };

function show(recs: Rec[]) {
  useData.setState((s) => {
    const next: Partial<Tables> = {};
    for (const r of recs) {
      const t = (next[r.type] ??= { ...s[r.type] } as never) as Record<string, unknown>;
      if (r.deleted) delete t[r.id]; else t[r.id] = r.data;
    }
    return next as DataState;
  });
}

let tail: Promise<unknown> = Promise.resolve();
/** Writes happen one at a time, each deciding what to write from the state left by the one before it. */
function commit(make: () => Rec[]): Promise<void> {
  const run = tail.then(() => write(make()));
  tail = run.catch(() => {});
  return run;
}
async function write(recs: Rec[]) {
  if (!recs.length) return;
  const stored: StoredRec[] = recs.map((r) => ({ ...r, updatedAt: nextStamp(meta.get(recKey(r))?.updatedAt, r.updatedAt), dirty: true }));
  await db().put(stored); // on disk first: what is on screen is always already saved
  for (const r of stored) meta.set(recKey(r), r);
  show(stored); onChange();
}

export type Change = { [K in EntityType]: { type: K; data: EntityMap[K] } | { type: K; id: string; deleted: true } }[EntityType];
export const save = <K extends EntityType>(type: K, data: EntityMap[K]) => commit(() => [{ type, id: data.id, data, deleted: false, updatedAt: Date.now() }]);
export const saveMany = (changes: Change[]) => commit(() => changes.map((c) => ('deleted' in c ? { type: c.type, id: c.id, data: {}, deleted: true, updatedAt: Date.now() } : { type: c.type, id: c.data.id, data: c.data, deleted: false, updatedAt: Date.now() })));
export const remove = (type: EntityType, ids: string[]) => saveMany(ids.map((id) => ({ type, id, deleted: true }) as Change));
/** Changes a record as it is at that moment. Does nothing if it was deleted meanwhile, or if f returns null. */
export const update = <K extends EntityType>(type: K, id: string, f: (cur: EntityMap[K]) => EntityMap[K] | null) => commit(() => {
  const cur = useData.getState()[type][id] as EntityMap[K] | undefined, data = cur && f(cur);
  return data ? [{ type, id, data, deleted: false, updatedAt: Date.now() }] : [];
});
export const patch = <K extends EntityType>(type: K, id: string, p: Partial<EntityMap[K]>) => update(type, id, (cur) => ({ ...cur, ...p }));

/** Applies records from the server. Unsent local edits that are newer stay put. */
export async function applyRemote(recs: Rec[], force = false): Promise<void> {
  const win = recs.filter((r) => force || remoteWins(meta.get(recKey(r)), r)).map((r) => ({ ...r, dirty: false }));
  if (!win.length) return;
  await db().put(win);
  for (const r of win) {
    meta.set(recKey(r), r);
    if (r.deleted && r.type === 'track') await db().deletePoints(r.id);
    if (r.deleted && r.type === 'media') await db().deleteBlob(r.id);
  }
  show(win);
}
export const markClean = (recs: StoredRec[]) => { for (const r of recs) { const m = meta.get(recKey(r)); if (m && m.updatedAt === r.updatedAt) m.dirty = false; } };

export async function loadAll(): Promise<void> {
  const t = empty();
  meta.clear();
  for (const r of await db().all()) {
    meta.set(recKey(r), { updatedAt: r.updatedAt, dirty: r.dirty });
    if (!r.deleted) (t[r.type] as Record<string, unknown>)[r.id] = r.data;
  }
  useData.setState({ ...t, ready: true });
}

export const settings = (): Settings => ({ ...DEFAULT_SETTINGS, ...useData.getState().settings.settings });
export const useSettings = (): Settings => { const s = useData((x) => x.settings.settings); return { ...DEFAULT_SETTINGS, ...s }; };
export const saveSettings = (p: Partial<Settings>) => save('settings', { ...settings(), ...p });

const STARTER: [string, string, string][] = [
  ['Hotels', 'hotel', '#7A4FBF'], ['Restaurants', 'food', '#C2410C'], ['EV Charging', 'ev', '#00845A'], ['Petrol Stations', 'fuel', '#B42318'],
  ['Tourist Attractions', 'sight', '#8A5A2B'], ['Camping', 'camp', '#4D7C0F'], ['Business Locations', 'work', '#1D5FA8'], ['Road Trips', 'road', '#475569'],
];
/** First start: a few folders to begin with. Fixed ids and an ancient timestamp, so they never duplicate or override anything. */
export async function seed(): Promise<void> {
  if (await db().getKv('seeded')) return;
  if (!Object.keys(useData.getState().category).length) {
    const recs: StoredRec[] = STARTER.map(([name, icon, color], i) => {
      const data: Category = { id: stableId(`starter:${name}`), name, parentId: null, order: i + 1, icon, color };
      return { type: 'category', id: data.id, updatedAt: 1, deleted: false, dirty: true, data };
    });
    await db().put(recs); recs.forEach((r) => meta.set(recKey(r), r)); show(recs);
  }
  await db().setKv('seeded', true);
}

export const newPoi = (p: Partial<Poi> & { lat: number; lon: number }): Poi => ({ id: crypto.randomUUID(), name: 'Important Location', categoryIds: [], tags: [], favorite: false, createdAt: Date.now(), ...p });
