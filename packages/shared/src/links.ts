import type { LatLon } from './types.ts';
import { validCoords } from './geo.ts';

export type ParsedLocation =
  | ({ kind: 'coords'; name?: string } & LatLon)
  /** A short link: only the server can follow it, because the site does not allow browsers to. */
  | { kind: 'short'; url: string; name?: string }
  /** A place name or address that needs geocoding. */
  | { kind: 'query'; query: string }
  | { kind: 'none' };

export const SHORT_LINK_HOSTS = ['maps.app.goo.gl', 'goo.gl', 'g.co', 'g.page', 'maps.apple', 'osm.org', 'share.google'];

const N = '(-?\\d{1,3}(?:\\.\\d+)?)';
const PAIR = new RegExp(`^\\s*\\(?\\s*(?:lat(?:itude)?\\s*[:=]?\\s*)?${N}\\s*°?\\s*(?:[,;\\s]|\\n)\\s*(?:lon(?:g|gitude)?|lng)?\\s*[:=]?\\s*${N}\\s*°?\\s*\\)?\\s*$`, 'i');

function pair(s: string | null | undefined): LatLon | null {
  if (!s) return null;
  const m = PAIR.exec(s.replace(/\+/g, ' '));
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return validCoords(lat, lon) ? { lat, lon } : null;
}

function dms(s: string): LatLon | null {
  const re = /(\d{1,3})\s*°\s*(?:(\d{1,2})\s*['′’]\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*(?:["″”]|''))?\s*([NSEW])/gi;
  const v: Record<string, number> = {};
  for (const m of s.matchAll(re)) {
    const d = +m[1] + +(m[2] ?? 0) / 60 + +(m[3] ?? 0) / 3600, h = m[4].toUpperCase();
    v[h === 'N' || h === 'S' ? 'lat' : 'lon'] = h === 'S' || h === 'W' ? -d : d;
  }
  return v.lat !== undefined && v.lon !== undefined && validCoords(v.lat, v.lon) ? { lat: v.lat, lon: v.lon } : null;
}

const clean = (s: string) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')).trim(); } catch { return s.trim(); } };

function parseUrl(raw: string): ParsedLocation {
  if (/^geo:/i.test(raw)) {
    const m = /^geo:(-?[\d.]+),(-?[\d.]+)[^?]*(?:\?(.*))?$/i.exec(raw);
    if (!m) return { kind: 'none' };
    const q = m[3] ? new URLSearchParams(m[3]).get('q') : null;
    const lab = q ? /^\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*(?:\((.*)\))?\s*$/.exec(q) : null;
    if (lab && validCoords(+lab[1], +lab[2])) return { kind: 'coords', lat: +lab[1], lon: +lab[2], name: lab[3] || undefined };
    if (+m[1] === 0 && +m[2] === 0 && q) return { kind: 'query', query: q };
    return validCoords(+m[1], +m[2]) ? { kind: 'coords', lat: +m[1], lon: +m[2] } : { kind: 'none' };
  }
  let u: URL;
  try { u = new URL(raw); } catch { return { kind: 'none' }; }
  const host = u.hostname.replace(/^www\./, ''), p = u.searchParams, path = u.pathname;

  if (/openstreetmap\.org$|^osm\.org$/.test(host)) {
    const mk = pair(`${p.get('mlat')},${p.get('mlon')}`);
    if (mk) return { kind: 'coords', ...mk };
    const h = /map=[\d.]+\/(-?[\d.]+)\/(-?[\d.]+)/.exec(u.hash);
    if (h && validCoords(+h[1], +h[2])) return { kind: 'coords', lat: +h[1], lon: +h[2] };
    if (p.get('query')) return { kind: 'query', query: p.get('query')! };
    return host === 'osm.org' ? { kind: 'short', url: raw } : { kind: 'none' };
  }
  if (host === 'maps.apple.com') {
    const c = pair(p.get('coordinate')) ?? pair(p.get('ll')) ?? pair(p.get('q')) ?? pair(p.get('daddr')) ?? pair(p.get('sll'));
    const name = [p.get('name'), p.get('q')].find((x) => x && !pair(x)) ?? undefined;
    if (c) return { kind: 'coords', ...c, name };
    const q = p.get('address') ?? p.get('q') ?? p.get('daddr');
    return q ? { kind: 'query', query: q } : { kind: 'none' };
  }
  if (/(^|\.)google\.(com|[a-z]{2}|com?\.[a-z]{2})$/.test(host)) {
    // consent.google.com wraps the real address
    const cont = p.get('continue');
    if (host.startsWith('consent.') && cont) return parseUrl(cont);
    const nm = /\/maps\/place\/([^/@]+)/.exec(path);
    const placeName = nm ? clean(nm[1]) : undefined;
    const name = placeName && !pair(placeName) && !dms(placeName) ? placeName : undefined;
    // !3d..!4d is the pin itself; @lat,lon is only where the camera was, so it comes last.
    const full = decodeURIComponentSafe(raw);
    const pins = [...full.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)];
    const pin = pins.at(-1);
    if (pin && validCoords(+pin[1], +pin[2])) return { kind: 'coords', lat: +pin[1], lon: +pin[2], name };
    for (const k of ['q', 'query', 'destination', 'daddr', 'll', 'center']) {
      const c = pair(p.get(k)?.replace(/^loc:/, ''));
      if (c) return { kind: 'coords', ...c, name };
    }
    const inPath = /\/maps\/(?:search|place|dir\/[^/]*)\/(-?\d+\.\d+),[+\s]*(-?\d+\.\d+)/.exec(clean(path));
    if (inPath && validCoords(+inPath[1], +inPath[2])) return { kind: 'coords', lat: +inPath[1], lon: +inPath[2], name };
    const at = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(full);
    if (at && validCoords(+at[1], +at[2])) return { kind: 'coords', lat: +at[1], lon: +at[2], name };
    const q = p.get('q') ?? p.get('query') ?? p.get('destination') ?? name;
    return q ? { kind: 'query', query: clean(q) } : { kind: 'none' };
  }
  if (SHORT_LINK_HOSTS.includes(host)) return { kind: 'short', url: raw };
  return { kind: 'none' };
}

function decodeURIComponentSafe(s: string) { try { return decodeURIComponent(s); } catch { return s; } }

/** Understands anything a person might paste or share: coordinates, map links, geo: URIs, addresses. */
export function parseLocation(input: string): ParsedLocation {
  const text = input.trim();
  if (!text) return { kind: 'none' };
  const c = pair(text) ?? dms(text);
  if (c) return { kind: 'coords', ...c };
  if (/^geo:/i.test(text)) return parseUrl(text);
  // People share "Place name\nhttps://…", and messages may hold several links: take the first that means a place.
  const urls = [...text.matchAll(/(?:https?:\/\/|geo:)[^\s<>"]+/gi)];
  const before = urls[0] && text.slice(0, urls[0].index).split('\n').map((l) => l.trim()).filter(Boolean)[0];
  for (const u of urls) {
    const r = parseUrl(u[0].replace(/[).,]+$/, ''));
    if (r.kind === 'none') continue;
    if (before && (r.kind === 'coords' || r.kind === 'short') && !r.name) return { ...r, name: before.slice(0, 120) };
    return r;
  }
  const inside = /(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/.exec(text);
  if (inside && validCoords(+inside[1], +inside[2])) return { kind: 'coords', lat: +inside[1], lon: +inside[2] };
  if (urls.length) return { kind: 'none' };
  return { kind: 'query', query: text.replace(/\s*\n\s*/g, ', ').slice(0, 300) };
}

/** Finds the position inside a Google Maps page, for links whose address holds only a name. */
export function positionInPage(html: string): (LatLon & { exact: boolean }) | null {
  const of = (m: RegExpExecArray | null, lat: number, lon: number, exact: boolean) => (m && validCoords(+m[lat], +m[lon]) ? { lat: +m[lat], lon: +m[lon], exact } : null);
  return of(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/.exec(html), 1, 2, true)
    ?? of(/[?&;]center=(-?\d{1,2}\.\d+)(?:%2C|,)(-?\d{1,3}\.\d+)/i.exec(html), 1, 2, false)
    ?? of(/APP_INITIALIZATION_STATE=\[\[\[-?[\d.]+,(-?\d{1,3}\.\d+),(-?\d{1,2}\.\d+)\]/.exec(html), 2, 1, false);
}

export const googleMapsLink = (p: LatLon) => `https://www.google.com/maps/search/?api=1&query=${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
export const googleNavLink = (p: LatLon) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat.toFixed(6)},${p.lon.toFixed(6)}&travelmode=driving&dir_action=navigate`;
export const appleNavLink = (p: LatLon) => `https://maps.apple.com/?daddr=${p.lat.toFixed(6)},${p.lon.toFixed(6)}&dirflg=d`;
export const wazeLink = (p: LatLon) => `https://waze.com/ul?ll=${p.lat.toFixed(6)},${p.lon.toFixed(6)}&navigate=yes`;
export const geoUri = (p: LatLon & { name?: string }) => `geo:${p.lat.toFixed(6)},${p.lon.toFixed(6)}?q=${p.lat.toFixed(6)},${p.lon.toFixed(6)}(${encodeURIComponent(p.name ?? 'Destination')})`;
