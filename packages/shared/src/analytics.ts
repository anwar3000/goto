import type { Stop, Track } from './types.ts';
import { haversine } from './geo.ts';
import { dayKey, trackDays } from './journey.ts';

export interface TravelStats {
  distance: number; journeys: number; days: number; movingMs: number;
  countries: string[]; cities: string[];
  longest: Track | null;
  averagePerDay: number;
  byMonth: Record<string, { distance: number; journeys: number }>;
  byYear: Record<string, { distance: number; journeys: number }>;
  byDay: Record<string, number>;
  mostVisited: { name: string; lat: number; lon: number; count: number; poiId?: string }[];
}

export function travelStats(tracks: Track[], stops: Stop[]): TravelStats {
  const byMonth: TravelStats['byMonth'] = {}, byYear: TravelStats['byYear'] = {}, byDay: Record<string, number> = {};
  const countries = new Set<string>(), cities = new Set<string>(), days = new Set<string>();
  let distance = 0, movingMs = 0, longest: Track | null = null;
  for (const t of tracks) {
    distance += t.distance; movingMs += t.movingMs;
    if (!longest || t.distance > longest.distance) longest = t;
    const d = dayKey(t.startedAt, t.tzOffset);
    byDay[d] = (byDay[d] ?? 0) + t.distance;
    for (const [map, k] of [[byMonth, d.slice(0, 7)], [byYear, d.slice(0, 4)]] as const) {
      const e = (map[k] ??= { distance: 0, journeys: 0 }); e.distance += t.distance; e.journeys++;
    }
    trackDays(t).forEach((x) => days.add(x));
    t.countries?.forEach((c) => countries.add(c)); t.cities?.forEach((c) => cities.add(c));
  }
  const groups: TravelStats['mostVisited'] = [];
  for (const s of stops) {
    if (s.country) countries.add(s.country);
    if (s.city) cities.add(s.city);
    const g = groups.find((x) => (s.poiId && x.poiId === s.poiId) || haversine(x, s) < 120);
    if (g) { g.count++; if (s.name) g.name = s.name; }
    else groups.push({ name: s.name ?? s.address ?? '', lat: s.lat, lon: s.lon, count: 1, poiId: s.poiId });
  }
  return {
    distance, movingMs, journeys: tracks.length, days: days.size, countries: [...countries].sort(), cities: [...cities].sort(),
    longest, averagePerDay: days.size ? distance / days.size : 0, byMonth, byYear, byDay,
    mostVisited: groups.sort((a, b) => b.count - a.count).slice(0, 10),
  };
}
