import { useEffect, useMemo, useState } from 'react';
import { haversine, type Category, type LatLon, type Poi } from '@goto/shared';
import { useData, saveMany, patch, type Change } from '../store/data.ts';
import { confirm, report, toast, useUi, ui, type SortMode } from '../store/ui.ts';
import { useLoc } from './location.ts';
import { roadDistances } from './routing.ts';
import { mapApi } from './mapapi.ts';

export const UNCAT = 'uncategorized';
export const childrenOf = (cats: Record<string, Category>, parent: string | null) => Object.values(cats).filter((c) => (c.parentId ?? null) === parent || (parent === null && !!c.parentId && !cats[c.parentId])).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
export function descendants(cats: Record<string, Category>, id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const c of Object.values(cats)) if (c.parentId === out[i] && !out.includes(c.id)) out.push(c.id);
  return out;
}
const folders = (p: Poi, cats: Record<string, Category>) => p.categoryIds.filter((c) => cats[c]);
export const inFolder = (p: Poi, id: string, cats: Record<string, Category>) => (id === UNCAT ? folders(p, cats).length === 0 : p.categoryIds.includes(id));
export function lookOf(p: Poi, cats: Record<string, Category>) { const c = cats[folders(p, cats)[0]]; return { color: p.color ?? c?.color ?? '#00704A', icon: p.icon ?? c?.icon ?? 'pin' }; }
/** A place shows on the map unless every folder it is in (or a folder above) is hidden. */
export function isVisible(p: Poi, cats: Record<string, Category>): boolean {
  const hidden = (id: string): boolean => { for (let c: Category | undefined = cats[id], i = 0; c && i < 20; c = cats[c.parentId ?? ''], i++) if (c.hidden) return true; return false; };
  const f = folders(p, cats);
  return !f.length || f.some((id) => !hidden(id));
}

/** The point distances are measured from. Follows GPS in 25 m steps so the list does not flicker. */
export function useReference(): (LatLon & { label: string }) | null {
  const ref = useUi((s) => s.prefs.ref), poi = useData((s) => s.poi[ref]);
  const lat = useLoc((s) => (s.fix ? Math.round(s.fix.lat * 4000) / 4000 : null)), lon = useLoc((s) => (s.fix ? Math.round(s.fix.lon * 4000) / 4000 : null));
  const [centre, setCentre] = useState(mapApi.center());
  useEffect(() => (ref === 'map' ? mapApi.onMove(() => setCentre(mapApi.center())) : undefined), [ref]);
  return useMemo(() => {
    if (poi) return { lat: poi.lat, lon: poi.lon, label: poi.name };
    if (ref === 'map') return centre && { ...centre, label: 'map centre' };
    const f = lat !== null && lon !== null ? useLoc.getState().fix : null;
    return f && { lat: f.lat, lon: f.lon, label: 'you' };
  }, [ref, poi, lat, lon, centre]);
}

export type Distances = Record<string, { m: number | null; road: boolean }>;
export function useDistances(pois: Poi[]): Distances {
  const ref = useReference(), sort = useUi((s) => s.prefs.sort), online = useUi((s) => s.online);
  const [road, setRoad] = useState<Record<string, number | null>>({});
  const ids = pois.map((p) => p.id).join();
  useEffect(() => {
    if (sort !== 'road' || !ref || !online) return;
    let live = true;
    const near = [...pois].sort((a, b) => haversine(ref, a) - haversine(ref, b)).slice(0, 200);
    roadDistances(ref, near).then((d) => { if (live) setRoad(d); }).catch((e) => { if (live) report(e); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort, ref && Math.round(ref.lat * 200), ref && Math.round(ref.lon * 200), ids, online]);
  return useMemo(() => Object.fromEntries(pois.map((p) => {
    const r = sort === 'road' ? road[p.id] : undefined;
    return [p.id, typeof r === 'number' ? { m: r, road: true } : { m: ref ? haversine(ref, p) : null, road: false }];
  })), [pois, ref, road, sort]);
}
export function sortPois(pois: Poi[], d: Distances, sort: SortMode): Poi[] {
  const dist = (p: Poi) => d[p.id]?.m ?? Infinity, byName = (a: Poi, b: Poi) => a.name.localeCompare(b.name);
  const cmp: Record<SortMode, (a: Poi, b: Poi) => number> = {
    nearest: (a, b) => dist(a) - dist(b) || byName(a, b), road: (a, b) => dist(a) - dist(b) || byName(a, b), farthest: (a, b) => dist(b) - dist(a) || byName(a, b),
    az: byName, za: (a, b) => byName(b, a), manual: (a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt),
  };
  return [...pois].sort((a, b) => { const x = cmp[sort](a, b); return Number.isNaN(x) ? byName(a, b) : x; });
}
export const matches = (p: Poi, q: string) => { const s = q.trim().toLowerCase(); return !s || [p.name, p.shortName, p.address, p.city, p.region, p.country, p.description, p.notes, ...p.tags].some((x) => x?.toLowerCase().includes(s)); };

export const nearbyDuplicate = (p: LatLon & { id?: string }): Poi | undefined => Object.values(useData.getState().poi).filter((o) => o.id !== p.id && haversine(o, p) < 40).sort((a, b) => haversine(a, p) - haversine(b, p))[0];
/** Folds `gone` into `keep`: folders, tags, notes, photos and visits move over. */
export async function mergePois(keep: Poi, gone: Poi) {
  const s = useData.getState(), u = <T,>(a: T[], b: T[]) => [...new Set([...a, ...b])];
  const merged: Poi = { ...gone, ...Object.fromEntries(Object.entries(keep).filter(([, v]) => v !== undefined && v !== '')), id: keep.id, name: keep.name === 'Important Location' ? gone.name : keep.name, categoryIds: u(keep.categoryIds, gone.categoryIds), tags: u(keep.tags, gone.tags), favorite: keep.favorite || gone.favorite, notes: [...new Set([keep.notes, gone.notes].filter(Boolean))].join('\n') || undefined, createdAt: Math.min(keep.createdAt, gone.createdAt) } as Poi;
  await saveMany([
    { type: 'poi', data: merged }, { type: 'poi', id: gone.id, deleted: true },
    ...Object.values(s.media).filter((m) => m.poiId === gone.id).map((m): Change => ({ type: 'media', data: { ...m, poiId: keep.id } })),
    ...Object.values(s.stop).filter((x) => x.poiId === gone.id).map((x): Change => ({ type: 'stop', data: { ...x, poiId: keep.id } })),
  ]);
}
export async function deletePois(ids: string[]): Promise<boolean> {
  const s = useData.getState(), list = ids.map((i) => s.poi[i]).filter(Boolean), media = Object.values(s.media).filter((m) => m.poiId && ids.includes(m.poiId));
  const what = list.length === 1 ? `“${list[0].name}”` : `${list.length} places`;
  if (!list.length || !(await confirm(`Delete ${what}?`, `${list.length === 1 ? 'It is' : 'They are'} removed from every folder${media.length ? `, with ${media.length} photos and voice notes` : ''}, on all your devices. Your travel history stays.`, `Delete ${list.length === 1 ? 'place' : 'places'}`))) return false;
  await saveMany([...list.map((p): Change => ({ type: 'poi', id: p.id, deleted: true })), ...media.map((m): Change => ({ type: 'media', id: m.id, deleted: true }))]);
  if (ids.includes(useUi.getState().poiId ?? '')) ui({ poiId: null });
  toast(`Deleted ${what}`);
  return true;
}
export const toggleFavorite = (p: Poi) => patch('poi', p.id, { favorite: !p.favorite });
export function openPoi(id: string) {
  const p = useData.getState().poi[id];
  if (!p) return;
  ui({ poiId: id, snap: 1, found: [], foundSel: null, follow: false });
  mapApi.fly(p, 15);
}
