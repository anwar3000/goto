import type { RoadFacts } from './roads.ts';
import type { LatLon } from './types.ts';
import { haversine, projectToSegment } from './geo.ts';

export interface RouteStep {
  /** metres from the start of the route to this manoeuvre */
  at: number;
  type: string;
  modifier?: string;
  exit?: number;
  road?: string;
  text: string;
}
export interface Route {
  provider: string;
  points: LatLon[];
  /** cumulative metres at each point */
  cum: number[];
  distance: number;
  duration: number;
  steps: RouteStep[];
  summary?: string;
  /** passes a toll, when the routing service says */
  toll?: boolean;
  /** metres by kind of road, once looked up */
  roads?: RoadFacts;
  /** a recorded journey followed backwards */
  back?: boolean;
}

export function cumulative(points: LatLon[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1] + haversine(points[i - 1], points[i]));
  return out;
}

const TURN: Record<string, string> = {
  uturn: 'Make a U-turn', 'sharp right': 'Turn sharp right', right: 'Turn right', 'slight right': 'Bear right',
  straight: 'Continue straight', 'slight left': 'Bear left', left: 'Turn left', 'sharp left': 'Turn sharp left',
};
const ord = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'th'}`;

export function instructionText(type: string, modifier?: string, road?: string, exit?: number): string {
  const onto = road ? ` onto ${road}` : '';
  const side = modifier?.includes('left') ? 'left' : modifier?.includes('right') ? 'right' : '';
  switch (type) {
    case 'depart': return road ? `Start on ${road}` : 'Start driving';
    case 'arrive': return side ? `Arrive, destination on the ${side}` : 'Arrive at your destination';
    case 'roundabout': case 'rotary': return `At the roundabout, take the ${exit ? `${ord(exit)} exit` : 'exit'}${onto}`;
    case 'exit roundabout': case 'exit rotary': return `Leave the roundabout${onto}`;
    case 'merge': return `Merge${side ? ` ${side}` : ''}${onto}`;
    case 'on ramp': return `Take the ramp${side ? ` on the ${side}` : ''}${onto}`;
    case 'off ramp': return `Take the exit${side ? ` on the ${side}` : ''}${onto}`;
    case 'fork': return `Keep ${side || 'straight'} at the fork${onto}`;
    case 'new name': case 'continue': if (!modifier || modifier === 'straight') return `Continue${onto}`;
  }
  return `${TURN[modifier ?? 'straight'] ?? 'Continue'}${onto}`;
}

export interface Progress {
  snapped: LatLon; along: number; offRoute: number;
  remaining: number; remainingMs: number;
  next: RouteStep | null; toNext: number;
}

/** Where we are on the route. lastAlong keeps loops and crossings from jumping us to a later pass. */
export function routeProgress(route: Route, pos: LatLon, lastAlong = 0): Progress {
  const { points, cum } = route;
  const search = (from: number, to: number) => {
    let best = { distance: Infinity, along: 0, point: pos as LatLon };
    for (let i = 1; i < points.length; i++) {
      if (cum[i] < from || cum[i - 1] > to) continue;
      const pr = projectToSegment(pos, points[i - 1], points[i]);
      if (pr.distance < best.distance) best = { distance: pr.distance, along: cum[i - 1] + (cum[i] - cum[i - 1]) * pr.t, point: pr.point };
    }
    return best;
  };
  let b = search(lastAlong - 100, lastAlong + 1500);
  if (b.distance > 60) { const all = search(-1, Infinity); if (all.distance < b.distance) b = all; }
  const total = cum[cum.length - 1] || 1;
  const remaining = Math.max(0, total - b.along);
  const next = route.steps.find((s) => s.type !== 'depart' && s.at > b.along + 8) ?? null;
  return {
    snapped: b.point, along: b.along, offRoute: b.distance, remaining,
    remainingMs: route.duration * 1000 * (remaining / total), next, toNext: next ? next.at - b.along : remaining,
  };
}

/** Where along a route each stop lies. The service marks them itself, which stays right when a road is used twice. */
export function viaMarks(route: Route, vias: LatLon[]): number[] {
  const w = route.steps.filter((s) => s.type === 'waypoint').map((s) => s.at);
  return w.length === vias.length ? w : vias.map((v) => routeProgress(route, v).along);
}

export interface RoutePlace { along: number; off: number }
/**
 * Where each place lies along a route: metres from its start, and how far off the road. Done once per route,
 * so following a drive only has to subtract the distance already covered.
 */
export function placesAlong(route: Route, places: (LatLon & { id: string })[], maxOff = 3000): Record<string, RoutePlace> {
  // One point per ~80 m is plenty for telling how far away a place is, and keeps long routes quick.
  const idx = [0];
  for (let i = 1; i < route.points.length; i++) if (route.cum[i] - route.cum[idx[idx.length - 1]] >= 80 || i === route.points.length - 1) idx.push(i);
  const pts = idx.map((i) => route.points[i]), cum = idx.map((i) => route.cum[i]), out: Record<string, RoutePlace> = {};
  let s = 90, n = -90, w = 180, e = -180;
  for (const p of pts) { s = Math.min(s, p.lat); n = Math.max(n, p.lat); w = Math.min(w, p.lon); e = Math.max(e, p.lon); }
  const dLat = maxOff / 111000, dLon = dLat / Math.max(0.1, Math.cos(((s + n) / 2) * Math.PI / 180));
  for (const p of places) {
    if (p.lat < s - dLat || p.lat > n + dLat || p.lon < w - dLon || p.lon > e + dLon) continue;
    let best: RoutePlace = { along: 0, off: Infinity };
    for (let i = 1; i < pts.length; i++) { const pr = projectToSegment(p, pts[i - 1], pts[i]); if (pr.distance < best.off) best = { off: pr.distance, along: cum[i - 1] + (cum[i] - cum[i - 1]) * pr.t }; }
    if (best.off <= maxOff) out[p.id] = best;
  }
  return out;
}

export interface Nearby<T> { place: T; distance: number; ahead: boolean; off: number }
/** What is coming up, nearest first, followed by what else is around. Places already passed count as around. */
export function nearbyPlaces<T extends LatLon & { id: string }>(places: T[], on: Record<string, RoutePlace>, along: number, pos: LatLon, o = { ahead: 50000, around: 15000, max: 30 }): Nearby<T>[] {
  const list = places.flatMap((place): Nearby<T>[] => {
    const r = on[place.id], left = r ? r.along - along : -1;
    if (r && left > -30 && left <= o.ahead) return [{ place, ahead: true, distance: Math.max(0, left) + r.off, off: r.off }];
    const d = haversine(pos, place);
    return d <= o.around ? [{ place, ahead: false, distance: d, off: r?.off ?? d }] : [];
  });
  return list.sort((a, b) => Number(b.ahead) - Number(a.ahead) || a.distance - b.distance).slice(0, o.max);
}
