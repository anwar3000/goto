import { haversine } from './geo.ts';
import type { Route } from './nav.ts';
import type { RouteChoice } from './types.ts';

export interface RoadFacts { total: number; main: number; small: number; toll: number }
export interface RoadEdge { length?: number; road_class?: string; lane_count?: number; use?: string; toll?: boolean }
export const NO_CHOICE: RouteChoice = { prefer: 'fastest', avoidTolls: false, avoidNarrow: false };

const MAIN = new Set(['motorway', 'trunk', 'primary', 'secondary']), SMALL = new Set(['residential', 'service_other', 'service']), SMALL_USE = new Set(['living_street', 'track', 'alley', 'driveway', 'service_road', 'parking_aisle']);
/** Adds up kilometres of road by kind. Widths are seldom on the map, so the class of road and its lanes stand in for them. */
export function roadFacts(edges: RoadEdge[], into: RoadFacts = { total: 0, main: 0, small: 0, toll: 0 }): RoadFacts {
  const f = { ...into };
  for (const e of edges) {
    const m = (e.length ?? 0) * 1000, c = e.road_class ?? '';
    f.total += m;
    if (e.toll) f.toll += m;
    if (MAIN.has(c)) f.main += m;
    else if (SMALL.has(c) || SMALL_USE.has(e.use ?? '') || (c === 'unclassified' && (e.lane_count ?? 1) < 2)) f.small += m;
  }
  return f;
}

/** Seconds this route is worth to the driver: its time, plus what they would rather give than use roads they dislike. */
function cost(r: Route, c: RouteChoice): number {
  const f = r.roads, km = (m: number) => m / 1000;
  let s = r.duration;
  if (c.avoidTolls && (r.toll || (f?.toll ?? 0) > 0)) s += 1e6;
  if (f && c.avoidNarrow) s += km(f.small) * 240;
  if (f && c.prefer === 'wide') s += km(f.total - f.main) * 60 + km(f.small) * 60;
  return s;
}
/** Best first. When the roads of some route are unknown, comparing them would be a guess, so the service's own order stays. */
export function rankRoutes(routes: Route[], c: RouteChoice): Route[] {
  if ((c.avoidNarrow || c.prefer === 'wide') && routes.some((r) => !r.roads)) return c.avoidTolls ? [...routes].sort((a, b) => Number(!!a.toll) - Number(!!b.toll)) : routes;
  return [...routes].sort((a, b) => cost(a, c) - cost(b, c));
}

const at = (r: Route, share: number) => { const d = r.cum[r.cum.length - 1] * share; return r.points[Math.max(0, r.cum.findIndex((x) => x >= d))]; };
/** Leaves out routes that are the same road again. */
export function distinctRoutes(routes: Route[], max = 3): Route[] {
  const out: Route[] = [];
  for (const r of routes) if (!out.some((o) => Math.abs(o.distance - r.distance) < Math.max(60, o.distance * 0.01) && [0.2, 0.35, 0.5, 0.65, 0.8].every((s) => haversine(at(o, s), at(r, s)) < Math.max(80, o.distance * 0.01)))) out.push(r);
  return out.slice(0, max);
}
/** The road or two most of the route follows, to tell the choices apart. */
export function viaRoads(r: Route): string {
  const by = new Map<string, number>();
  r.steps.forEach((s, i) => { if (s.road) by.set(s.road, (by.get(s.road) ?? 0) + (r.steps[i + 1]?.at ?? r.cum[r.cum.length - 1]) - s.at); });
  return [...by].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([n]) => n).join(', ');
}
