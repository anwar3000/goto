import { addProtocol, type StyleSpecification } from 'maplibre-gl';
import type { MapStyleId } from '../store/ui.ts';

const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

/** The map providers a user can pick. Add one here and it appears in the layers menu. */
export const MAP_STYLES: { id: MapStyleId; name: string; note: string; key?: 'google' }[] = [
  { id: 'auto', name: 'Streets', note: 'OpenStreetMap data, follows light and dark' },
  { id: 'osm', name: 'OpenStreetMap', note: 'The classic OSM look' },
  { id: 'satellite', name: 'Satellite', note: 'Free, good for landscapes. Google Satellite is sharper' },
  { id: 'terrain', name: 'Terrain', note: 'Contours and hill shading' },
  { id: 'google', name: 'Google Maps', note: 'Needs your Google key', key: 'google' },
  { id: 'google-sat', name: 'Google Satellite', note: 'Needs your Google key', key: 'google' },
  { id: 'google-terrain', name: 'Google Terrain', note: 'Needs your Google key', key: 'google' },
];

const raster = (tiles: string, attribution: string, maxzoom: number, tileSize = 256): StyleSpecification => ({
  version: 8, glyphs: GLYPHS, sources: { base: { type: 'raster', tiles: [tiles], tileSize, maxzoom, attribution } },
  layers: [{ id: 'base', type: 'raster', source: 'base' }],
});
/** Shown when no map can be loaded: places, routes and recordings still draw on it. */
export const blankStyle = (dark: boolean): StyleSpecification => ({ version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': dark ? '#16201B' : '#E6EBE4' } }] });

const sessions = new Map<string, Promise<string>>();
function googleSession(key: string, body: object): Promise<string> {
  const k = key + JSON.stringify(body);
  if (!sessions.has(k)) {
    const p = fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ language: 'en', region: 'IN', scale: 'scaleFactor2x', highDpi: true, ...body }) })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(`Google Maps: ${j.error?.message ?? r.status}`); return j.session as string; });
    p.catch(() => sessions.delete(k)); sessions.set(k, p);
  }
  return sessions.get(k)!;
}

export async function loadStyle(id: MapStyleId, dark: boolean, key?: string, traffic = false): Promise<StyleSpecification> {
  if (id.startsWith('google') && !key) id = 'auto';
  if (id === 'osm') return raster('https://tile.openstreetmap.org/{z}/{x}/{y}.png', OSM, 19);
  // The free 2016 images are no longer served. Later years are free for non-commercial use only.
  if (id === 'satellite') return raster('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg', '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless</a> by <a href="https://eox.at" target="_blank" rel="noopener">EOX IT Services GmbH</a> (Contains modified Copernicus Sentinel data 2024), CC BY-NC-SA 4.0', 14);
  if (id === 'terrain') return raster('https://a.tile.opentopomap.org/{z}/{x}/{y}.png', `${OSM}, SRTM, style © <a href="https://opentopomap.org" target="_blank" rel="noopener">OpenTopoMap</a> (CC-BY-SA)`, 17);
  if (id.startsWith('google')) {
    const type = { google: { mapType: 'roadmap' }, 'google-sat': { mapType: 'satellite', layerTypes: ['layerRoadmap'] }, 'google-terrain': { mapType: 'terrain', layerTypes: ['layerRoadmap'] } }[id as 'google'];
    const layers = [...((type as { layerTypes?: string[] }).layerTypes ?? []), ...(traffic ? ['layerTraffic'] : [])];
    const s = await googleSession(key!, { ...type, ...(layers.length ? { layerTypes: layers } : {}) });
    return raster(`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${s}&key=${encodeURIComponent(key!)}`, 'Google Maps', 22, 256);
  }
  const r = await cached(`https://tiles.openfreemap.org/styles/${dark ? 'dark' : 'liberty'}`, true);
  return JSON.parse(new TextDecoder().decode(r)) as StyleSpecification;
}

// ---- tile cache: every piece of map you have looked at stays available offline ----
const CACHE = 'goto-map-v1', MAX = 8000;
/** Google forbids storing its tiles, so those always go to the network. */
export const cacheable = (url: string) => /^https:\/\/(tiles\.openfreemap\.org|tile\.openstreetmap\.org|a\.tile\.opentopomap\.org|tiles\.maps\.eox\.at)\//.test(url);
let writes = 0;
async function cached(url: string, freshFirst = false, signal?: AbortSignal): Promise<ArrayBuffer> {
  const c = await caches.open(CACHE).catch(() => null), hit = await c?.match(url);
  const age = hit ? Date.now() - Number(hit.headers.get('x-saved') ?? 0) : Infinity;
  if (hit && !freshFirst && age < 14 * 86400000) return hit.arrayBuffer();
  try {
    const r = await fetch(url, { signal });
    if (!r.ok) throw new Error(`Map server error ${r.status}`);
    const b = await r.arrayBuffer();
    if (c) { void c.put(url, new Response(b.slice(0), { headers: { 'x-saved': String(Date.now()) } })).catch(() => {}); if (++writes % 200 === 0) void trim(c); }
    return b;
  } catch (e) { if (hit) return hit.arrayBuffer(); throw e; }
}
async function trim(c: Cache) { const keys = await c.keys(); for (const k of keys.slice(0, Math.max(0, keys.length - MAX))) await c.delete(k); }

let ready = false;
export function installCache() {
  if (ready) return; ready = true;
  addProtocol('kept', async (p, abort) => {
    const b = await cached(p.url.replace('kept://', 'https://'), false, abort.signal);
    return { data: p.type === 'json' ? JSON.parse(new TextDecoder().decode(b)) : p.type === 'string' ? new TextDecoder().decode(b) : b };
  });
}
