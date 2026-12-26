import { bearing, haversine, projectToSegment } from './geo.ts';
import { journeyStats, usablePoints } from './journey.ts';
import { cumulative, instructionText, type Route, type RouteStep } from './nav.ts';
import type { LatLon, TrackPoint } from './types.ts';

/** The shape of a recording without the wobble of GPS: points closer than `tol` metres to the line are left out. */
export function simplifyPath(points: LatLon[], tol = 8): LatLon[] {
  const p: LatLon[] = []; // waiting at a light or parked draws a knot of points: keep only what moved on
  for (const q of points) if (!p.length || haversine(p[p.length - 1], q) >= 12) p.push({ lat: q.lat, lon: q.lon });
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length), todo: [number, number][] = [[0, p.length - 1]]; keep[0] = keep[p.length - 1] = 1;
  while (todo.length) {
    const [a, b] = todo.pop()!; let far = tol, at = -1;
    for (let i = a + 1; i < b; i++) { const d = projectToSegment(p[i], p[a], p[b]).distance; if (d > far) { far = d; at = i; } }
    if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

const along = (pts: LatLon[], cum: number[], d: number): LatLon => {
  let i = 1; while (i < pts.length - 1 && cum[i] < d) i++;
  const t = Math.max(0, Math.min(1, (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1))), a = pts[i - 1], b = pts[i];
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
};
/** Turns read from the shape itself, since a recording has no road names. */
function turns(pts: LatLon[], cum: number[]): RouteStep[] {
  const total = cum[cum.length - 1], found: { at: number; angle: number }[] = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const at = cum[i]; if (at < 25 || total - at < 25) continue;
    const angle = ((bearing(pts[i], along(pts, cum, Math.min(total, at + 35))) - bearing(along(pts, cum, Math.max(0, at - 35)), pts[i]) + 540) % 360) - 180;
    if (Math.abs(angle) < 45) continue;
    const prev = found[found.length - 1];
    if (prev && at - prev.at < 50) { if (Math.abs(angle) > Math.abs(prev.angle)) found[found.length - 1] = { at, angle }; } else found.push({ at, angle });
  }
  return found.map(({ at, angle }) => { const a = Math.abs(angle), side = angle > 0 ? 'right' : 'left', modifier = a > 160 ? 'uturn' : a > 120 ? `sharp ${side}` : side; return { at, type: 'turn', modifier, text: instructionText('turn', modifier) }; });
}

/** A recorded journey turned round into a route that can be followed. Made on the device: the recording is sent nowhere. */
export function retraceRoute(recorded: TrackPoint[]): Route | null {
  const used = usablePoints(recorded), points = simplifyPath(used).reverse();
  if (points.length < 2) return null;
  const cum = cumulative(points), distance = cum[cum.length - 1];
  if (distance < 100) return null;
  const steps: RouteStep[] = [{ at: 0, type: 'depart', text: 'Go back the way you came' }, ...turns(points, cum), { at: distance, type: 'arrive', text: 'You are back where the journey started' }];
  return { provider: 'Your recording', points, cum, distance, duration: Math.max(1, journeyStats(used).movingMs / 1000), steps, summary: 'Your recorded path', back: true };
}

/** Where to get onto a path: the closest spot, and of equally close ones the first, so that a loop is not cut short. */
export function joinAt(route: Route, pos: LatLon, from = 0): { along: number; off: number } {
  const hits: { along: number; off: number }[] = [];
  for (let i = 1; i < route.points.length; i++) { if (route.cum[i] < from) continue; const p = projectToSegment(pos, route.points[i - 1], route.points[i]); hits.push({ along: Math.max(from, route.cum[i - 1] + (route.cum[i] - route.cum[i - 1]) * p.t), off: p.distance }); }
  const least = Math.min(...hits.map((h) => h.off));
  return hits.find((h) => h.off <= least + 30) ?? { along: from, off: Infinity };
}
/** The rest of a route from some distance on. */
export function routeFrom(route: Route, at: number): Route {
  const total = route.cum[route.cum.length - 1]; if (at < 1) return route;
  const points = [along(route.points, route.cum, at), ...route.points.filter((_, i) => route.cum[i] > at + 0.5)]; if (points.length < 2) points.push(route.points[route.points.length - 1]);
  const cum = cumulative(points), left = (total - at) / total;
  return { ...route, points, cum, distance: route.distance * left, duration: route.duration * left, steps: [{ ...route.steps[0], at: 0 }, ...route.steps.filter((s) => s.type !== 'depart' && s.at > at + 8).map((s) => ({ ...s, at: s.at - at }))] };
}
/** An ordinary route that leads onto a path, followed by the path. */
export function joinRoutes(lead: Route, path: Route): Route {
  const points = [...lead.points, ...path.points], cum = cumulative(points), shift = cum[lead.points.length];
  return { ...path, points, cum, distance: lead.distance + path.distance, duration: lead.duration + path.duration, steps: [...lead.steps.filter((s) => s.type !== 'arrive'), { at: shift, type: 'continue', text: 'Follow your recorded path' }, ...path.steps.filter((s) => s.type !== 'depart').map((s) => ({ ...s, at: s.at + shift }))] };
}
