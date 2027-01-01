import type { RoadFacts } from './roads.ts';
import type { LatLon } from './types.ts';
import { bearing, formatDistance, haversine, projectToSegment } from './geo.ts';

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
  /** which way the road goes here, in degrees */
  bearing: number;
}

/** Where we are on the route. lastAlong keeps loops and crossings from jumping us to a later pass. */
export function routeProgress(route: Route, pos: LatLon, lastAlong = 0): Progress {
  const { points, cum } = route;
  const search = (from: number, to: number) => {
    let best = { distance: Infinity, along: 0, point: pos as LatLon, i: 1 };
    for (let i = 1; i < points.length; i++) {
      if (cum[i] < from || cum[i - 1] > to) continue;
      const pr = projectToSegment(pos, points[i - 1], points[i]);
      if (pr.distance < best.distance) best = { distance: pr.distance, along: cum[i - 1] + (cum[i] - cum[i - 1]) * pr.t, point: pr.point, i };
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
    bearing: points.length > 1 ? bearing(points[b.i - 1], points[b.i]) : 0,
  };
}

/** The turns still to come, without the start. */
export const stepsAhead = (route: Route, along: number): RouteStep[] => route.steps.filter((s) => s.type !== 'depart' && s.at > along + 8);
/** The piece of road between two distances from the start. */
export function routePiece(route: Route, from: number, to: number): LatLon[] {
  const { points, cum } = route, total = cum[cum.length - 1], a = Math.max(0, from), b = Math.min(total, to);
  const at = (m: number) => { let i = 1; while (i < cum.length - 1 && cum[i] < m) i++; const t = (m - cum[i - 1]) / (cum[i] - cum[i - 1] || 1), p = points[i - 1], q = points[i]; return { lat: p.lat + (q.lat - p.lat) * t, lon: p.lon + (q.lon - p.lon) * t }; };
  return b > a ? [at(a), ...points.filter((_, i) => cum[i] > a + 0.5 && cum[i] < b - 0.5), at(b)] : [];
}

/** What has been said about the coming turn, so that each thing is said once and in order. */
export interface Told { at: number; stage: number }
/** 'Turn right' after 'then' or 'In 300 metres,'. */
const inner = (t: string) => t.replace(/^[A-Z](?=[a-z])/, (l) => l.toLowerCase());
const spokenDistance = (m: number, units: 'km' | 'mi') => formatDistance(m, units).replace(/ km$/, ' kilometres').replace(/ mi$/, ' miles').replace(/ m$/, ' metres').replace(/ ft$/, ' feet').replace(/\.0 /, ' ').replace(/^1 (\w+)s$/, '1 $1');
/**
 * The spoken directions: after each turn how far the road goes on, on fast roads an early word at two kilometres,
 * then in good time before the turn, and at the turn itself.
 */
export function spokenGuide(route: Route, p: Progress, speed: number | null, told: Told | null, units: 'km' | 'mi' = 'km'): { text: string | null; told: Told | null } {
  if (!p.next) return { text: null, told };
  const at = Math.round(p.next.at), v = speed ?? 10, d = p.toNext, before = told?.at === at ? told.stage : 0;
  const now = Math.max(40, v * 5), soon = Math.max(300, v * 25);
  const stage = d < now ? 4 : d < soon ? 3 : v > 20 && d < 2200 ? 2 : 1;
  if (stage <= before) return { text: null, told };
  const what = inner(p.next.text), out = { at, stage };
  if (stage === 4) {
    const after = route.steps.find((s) => s.at > p.next!.at + 8 && s.type !== 'depart');
    return { text: after && after.at - p.next.at < 150 ? `${p.next.text}, then ${inner(after.text)}` : p.next.text, told: out };
  }
  if (stage === 1) return { text: `Continue for ${spokenDistance(d, units)}, then ${what}`, told: out };
  return { text: `In ${spokenDistance(d, units)}, ${what}`, told: out };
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
