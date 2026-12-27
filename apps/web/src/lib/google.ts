/* eslint-disable @typescript-eslint/no-explicit-any */
import { haversine, type LatLon } from '@goto/shared';
import { settings } from '../store/data.ts';
import { setPrefs, toast, useUi, type Found } from '../store/ui.ts';

/**
 * Google's own knowledge of places, with the user's key and only when they turned it on. Google's rules shape this file:
 * results are shown on a Google map, nothing but the place id is stored, and every answer says it is from Google Maps.
 */
export const googleOn = () => (settings().googlePhotos && settings().keys?.google) || undefined;
/** Free look-ups in India are 7,000 a month; this stops a little before, counted on this device. */
export const LIMIT = 6000;
const month = () => new Date().toISOString().slice(0, 7);
export function googleUsed(): number { try { const c = JSON.parse(localStorage.getItem('goto.google') ?? '{}'); return c.month === month() ? c.n : 0; } catch { return 0; } }
function count() { const n = googleUsed(); if (n >= LIMIT) throw new Error(`GoTo stops at ${LIMIT.toLocaleString('en')} Google look-ups a month on this device, so that you are not charged. It starts again next month.`); try { localStorage.setItem('goto.google', JSON.stringify({ month: month(), n: n + 1 })); } catch { /* private window */ } }

async function call(path: string, mask: string, body?: object, signal?: AbortSignal): Promise<any> {
  const key = googleOn(); if (!key) throw new Error('Google information is off.');
  const r = await fetch(`https://places.googleapis.com/v1/${path}`, { method: body ? 'POST' : 'GET', signal: signal ?? AbortSignal.timeout(20000), headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'x-goog-fieldmask': mask }, body: body && JSON.stringify(body) }), j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 403 ? 'Google refused. In Google Cloud, enable “Places API (New)” and allow it for your key.' : `Google: ${j.error?.message ?? r.status}`);
  return j;
}

export interface Charger { type: string; kw?: number; count: number; free?: number; broken?: number; at?: number }
export interface GoogleInfo {
  rating?: number; ratings?: number; type?: string; openNow?: boolean; hours: string[]; closed?: 'now' | 'ever'; phone?: string; website?: string; page: string; chargers: Charger[];
  reviews: { by: string; page: string; when: string; stars: number; text: string }[];
}
const PLUG: Record<string, string> = { J1772: 'Type 1', TYPE_2: 'Type 2', CHADEMO: 'CHAdeMO', CCS_COMBO_1: 'CCS 1', CCS_COMBO_2: 'CCS 2', TESLA: 'Tesla', NACS: 'NACS', UNSPECIFIED_GB_T: 'GB/T', UNSPECIFIED_WALL_OUTLET: 'Wall socket' };
const chargers = (o: any): Charger[] => (o?.connectorAggregation ?? []).map((c: any): Charger => ({ type: PLUG[String(c.type).replace('EV_CONNECTOR_TYPE_', '')] ?? 'Other plug', kw: c.maxChargeRateKw || undefined, count: c.count ?? 0, free: c.availableCount, broken: c.outOfServiceCount, at: c.availabilityLastUpdateTime ? Date.parse(c.availabilityLastUpdateTime) : undefined }));
/** "1/2" free, or just how many there are when nobody reports it. */
export const badgeOf = (c: Charger[]) => { if (!c.length) return undefined; const all = c.reduce((s, x) => s + x.count, 0), known = c.filter((x) => x.free !== undefined); return known.length ? `${known.reduce((s, x) => s + x.free!, 0)}/${known.reduce((s, x) => s + x.count, 0)}` : String(all); };

const TYPES: Record<string, string[]> = { ev: ['electric_vehicle_charging_station'], food: ['restaurant', 'cafe'], toilet: ['public_bathroom'], hotel: ['lodging'], sight: ['tourist_attraction'], landmark: ['historical_landmark', 'cultural_landmark', 'park', 'beach'], mosque: ['mosque'], temple: ['hindu_temple'], church: ['church'], fuel: ['gas_station'], hospital: ['hospital'], pharmacy: ['pharmacy'], atm: ['atm'], shop: ['supermarket', 'shopping_mall'], parking: ['parking'], airport: ['airport'], camp: ['campground'] };
/** The nearest twenty of a kind, as many as Google gives at once. Turns the Google map on, where its rules want these shown. */
export async function googleNearby(kind: { id: string; label: string }, c: LatLon, metres: number): Promise<Found[]> {
  count();
  const f = (x: string) => `places.${x}`, mask = ['id', 'displayName', 'location', 'rating', 'userRatingCount', 'businessStatus', 'currentOpeningHours.openNow', ...(kind.id === 'ev' ? ['evChargeOptions'] : [])].map(f).join(',');
  const j = await call('places:searchNearby', mask, { includedTypes: TYPES[kind.id], maxResultCount: 20, rankPreference: 'DISTANCE', locationRestriction: { circle: { center: { latitude: c.lat, longitude: c.lon }, radius: Math.min(50000, Math.max(300, metres)) } } });
  if (!useUi.getState().prefs.mapStyle.startsWith('google')) { setPrefs({ mapStyle: 'google' }); toast('Changed to the Google map, where Google places have to be shown.', 'info'); }
  return (j.places ?? []).filter((p: any) => p.location && p.businessStatus !== 'CLOSED_PERMANENTLY').map((p: any): Found => {
    const e = chargers(p.evChargeOptions), badge = badgeOf(e);
    return { id: `google:${p.id}`, googleId: p.id, lat: p.location.latitude, lon: p.location.longitude, name: p.displayName?.text ?? kind.label, kind: kind.id, label: kind.label, badge,
      address: [p.rating && `★ ${p.rating.toFixed(1)}`, p.businessStatus === 'CLOSED_TEMPORARILY' ? 'Closed for now' : p.currentOpeningHours?.openNow === true ? 'Open' : p.currentOpeningHours?.openNow === false ? 'Closed' : '', badge?.includes('/') ? `${badge.replace('/', ' of ')} free` : badge && `${badge} plugs`].filter(Boolean).join(', ') };
  }).sort((a: Found, b: Found) => haversine(c, a) - haversine(c, b));
}
/** Same reach as the free search: the map in view, or so many kilometres around the user. Google allows 50 at most. */
export async function googleArea(kind: { id: string; label: string }, view: [number, number, number, number], centre: LatLon, me: LatLon | null): Promise<{ found: Found[]; widened: boolean }> {
  const km = settings().searchKm ?? 0;
  if (km) return { found: await googleNearby(kind, me ?? centre, km * 1000), widened: false };
  const r = haversine({ lat: view[1], lon: view[0] }, { lat: view[3], lon: view[2] }) / 2, inView = (await googleNearby(kind, centre, r)).filter((f) => f.lon > view[0] && f.lon < view[2] && f.lat > view[1] && f.lat < view[3]);
  if (inView.length || r >= 25000) return { found: inView, widened: false };
  return { found: await googleNearby(kind, centre, 25000), widened: true };
}

/** Finds the place by name at its position. Asking for the id alone is free. */
export async function googleId(q: LatLon & { name: string }, signal?: AbortSignal): Promise<string | undefined> {
  const d = 0.005, corner = (s: number) => ({ latitude: q.lat + s * d, longitude: q.lon + s * d });
  return (await call('places:searchText', 'places.id', { textQuery: q.name, pageSize: 1, locationRestriction: { rectangle: { low: corner(-1), high: corner(1) } } }, signal)).places?.[0]?.id;
}
export async function googleInfo(id: string, signal?: AbortSignal): Promise<GoogleInfo> {
  count();
  const p = await call(`places/${encodeURIComponent(id)}`, 'rating,userRatingCount,primaryTypeDisplayName,businessStatus,currentOpeningHours,regularOpeningHours,nationalPhoneNumber,websiteUri,googleMapsUri,evChargeOptions,reviews', undefined, signal), web = (u?: string) => (u && /^https?:\/\//.test(u) ? u : undefined);
  const h = p.currentOpeningHours ?? p.regularOpeningHours;
  return { rating: p.rating, ratings: p.userRatingCount, type: p.primaryTypeDisplayName?.text, openNow: h?.openNow, hours: h?.weekdayDescriptions ?? [], closed: p.businessStatus === 'CLOSED_PERMANENTLY' ? 'ever' : p.businessStatus === 'CLOSED_TEMPORARILY' ? 'now' : undefined,
    phone: p.nationalPhoneNumber, website: web(p.websiteUri), page: web(p.googleMapsUri) ?? 'https://www.google.com/maps', chargers: chargers(p.evChargeOptions),
    reviews: (p.reviews ?? []).map((r: any) => ({ by: r.authorAttribution?.displayName ?? 'Google user', page: web(r.googleMapsUri) ?? web(r.authorAttribution?.uri) ?? 'https://www.google.com/maps', when: r.relativePublishTimeDescription ?? '', stars: r.rating ?? 0, text: r.text?.text ?? r.originalText?.text ?? '' })) };
}
