import type { LatLon } from '@goto/shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** A photo others published. Both sources require showing who took it. */
export interface WebPhoto { id: string; thumb: string; large: string; page: string; by: string; licence: string; source: 'Wikimedia Commons' | 'Google Maps'; /** taken at the spot, but not necessarily of the place itself */ nearby: boolean }

const plain = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const https = (u: unknown): u is string => typeof u === 'string' && u.startsWith('https://');

async function ask(params: Record<string, string>, nearby: boolean, signal: AbortSignal): Promise<WebPhoto[]> {
  const u = new URL('https://commons.wikimedia.org/w/api.php');
  u.search = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', prop: 'imageinfo', iiprop: 'url|mime|extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName', iiurlwidth: '960', ...params }).toString();
  const j = await (await fetch(u, { signal })).json();
  if (j.error) throw new Error(j.error.info);
  return ((j.query?.pages ?? []) as any[]).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).flatMap((p): WebPhoto[] => {
    const i = p.imageinfo?.[0];
    if (!i || !/^image\/(jpeg|png|webp)$/.test(i.mime) || !https(i.thumburl) || !https(i.descriptionurl)) return [];
    return [{ id: p.title, thumb: i.thumburl, large: i.thumburl, page: i.descriptionurl, by: plain(i.extmetadata?.Artist?.value ?? '').slice(0, 80) || 'Unknown', licence: plain(i.extmetadata?.LicenseShortName?.value ?? '') || 'see source', source: 'Wikimedia Commons', nearby }];
  });
}

export interface PhotoQuery extends LatLon { googleId?: string; name: string; /** the wikimedia_commons tag from OpenStreetMap */ commons?: string }
const COMMON = new Set('access entrance the and for near from with temple church mosque masjid road street lane junction beach hotel restaurant cafe museum park garden station hospital view point viewpoint hill hills lake river dam falls waterfall palace fort cave rock cut resort city town village centre center mall shop india kerala important location selected spot'.split(' '));
/** The words that tell this place from others: no "Temple", "Road" or "Access to". */
export function nameWords(name: string): string[] {
  const all = name.split(',')[0].split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 2 && !/^\d+$/.test(w));
  return all.filter((w) => w.length > 3 && !COMMON.has(w.toLowerCase()));
}

const cache = new Map<string, WebPhoto[]>();
/** Photos of the place by name first, then ones taken within 250 m. Each lookup may fail without spoiling the others. */
export async function findPhotos(q: PhotoQuery, signal: AbortSignal): Promise<WebPhoto[]> {
  const key = `${q.name}|${q.lat.toFixed(4)}|${q.lon.toFixed(4)}`, at = `${q.lat.toFixed(5)}|${q.lon.toFixed(5)}`;
  if (cache.has(key)) return cache.get(key)!;
  const words = nameWords(q.name), spot = `nearcoord:5km,${q.lat.toFixed(4)},${q.lon.toFixed(4)}`, jobs: Promise<WebPhoto[]>[] = [];
  const search = (text: string) => ask({ generator: 'search', gsrnamespace: '6', gsrlimit: '12', gsrsearch: text }, false, signal);
  if (q.commons?.startsWith('File:')) jobs.push(ask({ titles: q.commons }, false, signal));
  if (q.commons?.startsWith('Category:')) jobs.push(ask({ generator: 'categorymembers', gcmtitle: q.commons, gcmtype: 'file', gcmlimit: '12' }, false, signal));
  if (words.length > 1) jobs.push(search(words.join(' '))); // every word: finds photos without a position too
  // Its most telling word, close by. Map names carry extra words ("Access to …") that no photo title has.
  if (words.length) { const key = [...words].sort((a, b) => b.length - a.length)[0]; jobs.push(search(`${key} ${spot}`).then((l) => l.map((p) => ({ ...p, nearby: !p.id.toLowerCase().includes(key.toLowerCase()) })))); }
  const around = (m: string) => ask({ generator: 'geosearch', ggsnamespace: '6', ggscoord: at, ggsradius: m, ggslimit: '12' }, true, signal);
  jobs.push(around('300').then((l) => (l.length ? l : around('1000'))));
  const done = await Promise.allSettled(jobs), seen = new Set<string>();
  if (done.every((d) => d.status === 'rejected')) throw new Error(navigator.onLine ? 'The photo service did not answer. Try again in a moment.' : 'Photos need a connection.');
  const list = done.flatMap((d) => (d.status === 'fulfilled' ? d.value : [])).filter((p) => !seen.has(p.id) && seen.add(p.id)).sort((a, b) => Number(a.nearby) - Number(b.nearby)).slice(0, 16);
  if (done.every((d) => d.status === 'fulfilled')) cache.set(key, list); // a half answer is worth asking again
  return list;
}

/** Google's photos of a place, on the user's own key. Nothing of it is kept, as Google requires. */
export async function googlePhotos(q: PhotoQuery, key: string, signal: AbortSignal): Promise<WebPhoto[]> {
  if (!nameWords(q.name).length && /^(Important Location|Selected spot)$/.test(q.name)) return [];
  const call = async (path: string, mask: string, body?: object) => {
    const r = await fetch(`https://places.googleapis.com/v1/${path}`, { method: body ? 'POST' : 'GET', signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'x-goog-fieldmask': mask }, body: body && JSON.stringify(body) }), j = await r.json();
    if (!r.ok) throw new Error(r.status === 403 ? 'Google refused the photos. Enable “Places API (New)” for your key, then try again.' : `Google photos: ${j.error?.message ?? r.status}`);
    return j;
  };
  const d = 0.01, corner = (s: number) => ({ latitude: q.lat + s * d, longitude: q.lon + s * d });
  // Asking for the id alone, then the photo list, costs nothing. Only the pictures themselves are counted.
  const id = q.googleId ?? (await call('places:searchText', 'places.id', { textQuery: q.name, pageSize: 1, locationRestriction: { rectangle: { low: corner(-1), high: corner(1) } } })).places?.[0]?.id;
  if (!id) return [];
  return ((await call(`places/${id}`, 'photos')).photos ?? []).slice(0, 6).map((p: any): WebPhoto => {
    const url = `https://places.googleapis.com/v1/${p.name}/media?maxWidthPx=1000&key=${encodeURIComponent(key)}`, who = p.authorAttributions?.[0]?.displayName;
    return { id: p.name, thumb: url, large: url, page: https(p.googleMapsUri) ? p.googleMapsUri : 'https://www.google.com/maps', by: who ?? 'Google user', licence: '', source: 'Google Maps', nearby: false };
  });
}
