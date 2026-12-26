import type { LatLon } from '@goto/shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** A freely licensed photo from Wikimedia Commons. The licences require showing who took it. */
export interface WebPhoto { id: string; thumb: string; large: string; page: string; by: string; licence: string; /** taken at the spot, but not necessarily of the place itself */ nearby: boolean }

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
    return [{ id: p.title, thumb: i.thumburl, large: i.thumburl, page: i.descriptionurl, by: plain(i.extmetadata?.Artist?.value ?? '').slice(0, 80) || 'Unknown', licence: plain(i.extmetadata?.LicenseShortName?.value ?? '') || 'see source', nearby }];
  });
}

export interface PhotoQuery extends LatLon { name: string; /** the wikimedia_commons tag from OpenStreetMap */ commons?: string }
const cache = new Map<string, WebPhoto[]>();
/** Photos of the place by name first, then ones taken within 250 m. Each lookup may fail without spoiling the others. */
export async function findPhotos(q: PhotoQuery, signal: AbortSignal): Promise<WebPhoto[]> {
  const key = `${q.name}|${q.lat.toFixed(4)}|${q.lon.toFixed(4)}`, at = `${q.lat.toFixed(5)}|${q.lon.toFixed(5)}`;
  if (cache.has(key)) return cache.get(key)!;
  const name = q.name.replace(/["|:]/g, ' ').trim(), jobs: Promise<WebPhoto[]>[] = [];
  if (q.commons?.startsWith('File:')) jobs.push(ask({ titles: q.commons }, false, signal));
  if (q.commons?.startsWith('Category:')) jobs.push(ask({ generator: 'categorymembers', gcmtitle: q.commons, gcmtype: 'file', gcmlimit: '12' }, false, signal));
  if (name && !['Important Location', 'Selected spot'].includes(name)) jobs.push(ask({ generator: 'search', gsrnamespace: '6', gsrlimit: '10', gsrsearch: `${name} nearcoord:5km,${q.lat.toFixed(4)},${q.lon.toFixed(4)}` }, false, signal));
  jobs.push(ask({ generator: 'geosearch', ggsnamespace: '6', ggscoord: at, ggsradius: '250', ggslimit: '12' }, true, signal));
  const done = await Promise.allSettled(jobs), seen = new Set<string>();
  if (done.every((d) => d.status === 'rejected')) throw new Error(navigator.onLine ? 'The photo service did not answer. Try again in a moment.' : 'Photos need a connection.');
  const list = done.flatMap((d) => (d.status === 'fulfilled' ? d.value : [])).filter((p) => !seen.has(p.id) && seen.add(p.id)).slice(0, 16);
  if (done.every((d) => d.status === 'fulfilled')) cache.set(key, list); // a half answer is worth asking again
  return list;
}
