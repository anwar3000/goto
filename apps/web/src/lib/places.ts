import { haversine, parseLocation, positionInPage, type LatLon, type ParsedLocation, type Stop } from '@goto/shared';
import { getAccount, api } from './api.ts';
import { isNative, native } from './native.ts';
import { settings, update, useData } from '../store/data.ts';
import type { Found } from '../store/ui.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Search and address lookup. Each service sits behind one function, so any of them can be swapped. */
const base = (k: 'photon' | 'nominatim' | 'overpass') => (settings().endpoints?.[k] || { photon: 'https://photon.komoot.io', nominatim: 'https://nominatim.openstreetmap.org', overpass: 'https://overpass-api.de/api/interpreter' }[k]).replace(/\/+$/, '');

async function getJson(url: string, init: RequestInit = {}, what = 'The search service'): Promise<any> {
  let r: Response;
  try { r = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(25000) }); }
  catch (e) { if (init.signal?.aborted) throw e; throw new Error(navigator.onLine ? `${what} did not answer. Try again in a moment.` : 'You are offline. Saved places still work.'); }
  if (r.status === 429 || r.status === 504) throw new Error(`${what} is busy. Wait a few seconds and try again.`);
  if (!r.ok) throw new Error(`${what} answered with error ${r.status}.`);
  return r.json();
}

export async function geocode(q: string, near?: LatLon | null, signal?: AbortSignal): Promise<Found[]> {
  const u = new URL(`${base('photon')}/api/`);
  u.searchParams.set('q', q); u.searchParams.set('limit', '12'); u.searchParams.set('lang', 'en');
  if (near) { u.searchParams.set('lat', near.lat.toFixed(2)); u.searchParams.set('lon', near.lon.toFixed(2)); } // ~1 km: enough to rank by, not enough to trace
  const j = await getJson(u.href, { signal });
  return j.features.map((f: any): Found => {
    const p = f.properties, [lon, lat] = f.geometry.coordinates, street = [p.street, p.housenumber].filter(Boolean).join(' ');
    const e = p.extent; // [west, north, east, south]
    return {
      id: `${p.osm_type}${p.osm_id}`, lat, lon, name: p.name ?? (street || p.city || p.country), kind: String(p.osm_value ?? '').replace(/_/g, ' '),
      address: [...new Set([street, p.district, p.city, p.state, p.country].filter(Boolean))].join(', '), city: p.city ?? (p.type === 'city' ? p.name : undefined), region: p.state, country: p.country,
      bbox: e ? [e[0], e[3], e[2], e[1]] : undefined,
    };
  });
}

let gate: Promise<unknown> = Promise.resolve();
/** Nominatim allows one request per second; this queue keeps to it. */
export function reverse(p: LatLon): Promise<{ address?: string; city?: string; region?: string; country?: string } | null> {
  const run = gate.then(async () => {
    const j = await getJson(`${base('nominatim')}/reverse?format=jsonv2&lat=${p.lat}&lon=${p.lon}&zoom=18&accept-language=en`, {}, 'The address service');
    const a = j.address;
    return a ? { address: j.display_name as string, city: a.city ?? a.town ?? a.village ?? a.municipality ?? a.county, region: a.state, country: a.country } : null;
  });
  gate = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1100)));
  return run;
}

export const KINDS = [
  { id: 'hotel', label: 'Hotels', icon: 'hotel', q: 'nwr[tourism~"^(hotel|guest_house|hostel|motel|resort)$"]' },
  { id: 'food', label: 'Restaurants', icon: 'food', q: 'nwr[amenity~"^(restaurant|cafe|fast_food)$"]' },
  { id: 'ev', label: 'EV chargers', icon: 'ev', q: 'nwr[amenity=charging_station]' },
  { id: 'fuel', label: 'Petrol', icon: 'fuel', q: 'nwr[amenity=fuel]' },
  { id: 'sight', label: 'Sights', icon: 'sight', q: 'nwr[tourism~"^(attraction|museum|viewpoint|zoo|theme_park|gallery)$"][name]' },
  { id: 'hospital', label: 'Hospitals', icon: 'hospital', q: 'nwr[amenity~"^(hospital|clinic)$"]' },
  { id: 'parking', label: 'Parking', icon: 'parking', q: 'nwr[amenity=parking][access!=private]' },
  { id: 'airport', label: 'Airports', icon: 'airport', q: 'nwr[aeroway=aerodrome][name]' },
  { id: 'camp', label: 'Camping', icon: 'camp', q: 'nwr[tourism~"^(camp_site|caravan_site)$"]' },
] as const;

export async function discover(kind: (typeof KINDS)[number], b: [number, number, number, number], centre: LatLon): Promise<Found[]> {
  const diag = haversine({ lat: b[1], lon: b[0] }, { lat: b[3], lon: b[2] });
  if (diag > (kind.id === 'airport' ? 2_000_000 : 400_000)) throw new Error('Zoom in to a region or city, then search this area.');
  const j = await getJson(base('overpass'), { method: 'POST', body: new URLSearchParams({ data: `[out:json][timeout:25][bbox:${b[1]},${b[0]},${b[3]},${b[2]}];${kind.q};out center 150;` }) }, 'The places service');
  return j.elements.map((e: any): Found => {
    const t = e.tags ?? {}, street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
    return { id: `${e.type}${e.id}`, lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon, name: t['name:en'] ?? t.name ?? t.operator ?? t.brand ?? kind.label.replace(/s$/, ''), kind: kind.id, address: [street, t['addr:city']].filter(Boolean).join(', ') || undefined, city: t['addr:city'], website: t.website ?? t['contact:website'], phone: t.phone ?? t['contact:phone'], commons: t.wikimedia_commons };
  }).filter((f: Found) => Number.isFinite(f.lat)).sort((x: Found, y: Found) => haversine(centre, x) - haversine(centre, y));
}

/** Turns whatever was pasted or shared into a location, asking the server (or Android) to follow short links. */
export async function understand(text: string): Promise<ParsedLocation & { approximate?: boolean }> {
  const p = parseLocation(text);
  if (p.kind !== 'short') return p;
  const keep = <T extends ParsedLocation>(r: T): T => (p.name && r.kind === 'coords' ? { ...r, name: p.name } : r);
  if (isNative) {
    const r = await native.resolveRedirect({ url: p.url }).catch(() => null);
    const q = r && parseLocation(r.url);
    if (q?.kind === 'coords') return keep(q);
    const at = r && positionInPage(r.body);
    if (at) return keep({ kind: 'coords', lat: at.lat, lon: at.lon, name: q?.kind === 'query' ? q.query : undefined, approximate: !at.exact });
    if (q?.kind === 'query') return q;
  }
  if (!getAccount()) throw new Error('Short map links are opened by your GoTo server. Sign in first, or pick the spot on the map.');
  return keep(await api<ParsedLocation & { approximate?: boolean }>('/api/resolve', { url: p.url }));
}

/** Looks for a full "name, street, town" line, then for shorter forms of it, since a free map rarely knows every shop. */
export async function geocodeLoose(q: string, near?: LatLon | null): Promise<{ found: Found[]; exact: boolean }> {
  const parts = q.split(',').map((x) => x.replace(/\b\d{6}\b/g, '').trim()).filter(Boolean), tries = [...new Set([q, parts.slice(0, 2).join(', '), [parts[0], parts.at(-2)].filter(Boolean).join(', '), parts[0], parts.slice(1).join(', '), parts.slice(-3).join(', ')])].filter((x) => x.length > 2);
  for (const [i, t] of tries.entries()) { const found = await geocode(t, near); if (found.length) return { found, exact: i === 0 }; }
  return { found: [], exact: false };
}

// ---- addresses for stops, filled in quietly when there is a connection ----
let busy = false;
export function queueLookups(): void {
  if (busy || !navigator.onLine || !settings().lookupAddresses) return;
  const todo = Object.values(useData.getState().stop).filter((s) => !s.address).sort((a, b) => b.arriveAt - a.arriveAt)[0];
  if (!todo) return;
  busy = true;
  void lookup(todo).then((ok) => { busy = false; if (ok) queueLookups(); });
}
async function lookup(s: Stop): Promise<boolean> {
  try {
    const known = Object.values(useData.getState().stop).find((o) => o.address && haversine(o, s) < 60);
    const a = known ? { address: known.address, city: known.city, country: known.country } : await reverse(s);
    const add = (l: string[] | undefined, x?: string) => (x ? [...new Set([...(l ?? []), x])] : l);
    await update('stop', s.id, (cur) => ({ ...cur, address: a?.address ?? 'No address found', city: a?.city, country: a?.country }));
    await update('track', s.trackId, (t) => ({ ...t, cities: add(t.cities, a?.city), countries: add(t.countries, a?.country), endPlace: s.arriveAt === t.endedAt ? a?.city ?? t.endPlace : t.endPlace }));
    return true;
  } catch { return false; } // tried again after the next journey or reconnect
}
