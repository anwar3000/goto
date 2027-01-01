import { NO_CHOICE, bboxOf, cumulative, decodePolyline, distinctRoutes, encodePolyline, instructionText, rankRoutes, roadFacts, type LatLon, type Route, type RouteChoice, type RouteStep } from '@goto/shared';
import { settings } from '../store/data.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Engine { route(pts: LatLon[], alternatives: boolean): Promise<Route[]>; matrix(pts: LatLon[], from?: number): Promise<{ distance: (number | null)[][]; duration: (number | null)[][] }> }

async function call(url: string, init?: RequestInit): Promise<any> {
  let r: Response;
  try { r = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) }); } catch { throw new Error(navigator.onLine ? 'The routing service did not answer. Try again in a moment.' : 'Routes need a connection. You can still open the place in Google Maps.'); }
  const j = await r.json().catch(() => null);
  if (r.status === 429) throw new Error('The routing service is busy. Wait a few seconds and try again.');
  if (!r.ok || !j) throw new Error(/NoRoute|NoSegment/.test(j?.code) || j?.error_code === 442 ? 'There is no drivable road between these places.' : j?.message ?? j?.error ?? `The routing service answered with error ${r.status}.`);
  return j;
}
const finish = (provider: string, points: LatLon[], distance: number, duration: number, steps: RouteStep[], summary?: string): Route => ({ provider, points, cum: cumulative(points), distance, duration, steps, summary });
const ll = (p: LatLon) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`;

/** The way the car is going, so that a new route does not begin with driving backwards. */
const going = (p: LatLon & { heading?: number | null; speed?: number | null }) => (p.heading != null && (p.speed ?? 0) > 3 ? Math.round(p.heading) % 360 : null);

const osrm: Engine = {
  async route(pts, alternatives) {
    const b = (settings().endpoints?.osrm || 'https://routing.openstreetmap.de/routed-car').replace(/\/+$/, '');
    const u = `${b}/route/v1/driving/${pts.map(ll).join(';')}?overview=full&geometries=polyline&steps=true&alternatives=${alternatives && pts.length === 2 ? 3 : 'false'}`, h = going(pts[0]);
    const j = h === null ? await call(u) : await call(`${u}&bearings=${h},60${';'.repeat(pts.length - 1)}`).catch(() => call(u));
    return j.routes.map((r: any) => {
      const points = decodePolyline(r.geometry), cum = cumulative(points), scale = cum[cum.length - 1] / (r.distance || 1);
      const steps: RouteStep[] = []; let at = 0;
      r.legs.forEach((leg: any, li: number) => leg.steps.forEach((s: any) => {
        const m = s.maneuver, lastLeg = li === r.legs.length - 1;
        if (!(m.type === 'depart' && li > 0)) {
          const type = m.type === 'arrive' && !lastLeg ? 'waypoint' : m.type;
          steps.push({ at: at * scale, type, modifier: m.modifier, exit: m.exit, road: s.ref ? (s.name ? `${s.name} (${s.ref})` : s.ref) : s.name || undefined, text: type === 'waypoint' ? `Stop ${li + 1} is here` : instructionText(m.type, m.modifier, s.name || s.ref, m.exit) });
        }
        at += s.distance;
      }));
      return finish('OSRM', points, r.distance, r.duration, steps, r.legs.map((l: any) => l.summary).filter(Boolean).join(', '));
    });
  },
  async matrix(pts, from) {
    const b = (settings().endpoints?.osrm || 'https://routing.openstreetmap.de/routed-car').replace(/\/+$/, '');
    const j = await call(`${b}/table/v1/driving/${pts.map(ll).join(';')}?annotations=distance,duration${from !== undefined ? `&sources=${from}` : ''}`);
    return { distance: j.distances, duration: j.durations };
  },
};

const VT: Record<number, [string, string?]> = { 1: ['depart'], 4: ['arrive'], 5: ['arrive', 'right'], 6: ['arrive', 'left'], 8: ['continue'], 9: ['turn', 'slight right'], 10: ['turn', 'right'], 11: ['turn', 'sharp right'], 12: ['turn', 'uturn'], 13: ['turn', 'uturn'], 14: ['turn', 'sharp left'], 15: ['turn', 'left'], 16: ['turn', 'slight left'], 18: ['on ramp', 'right'], 19: ['on ramp', 'left'], 20: ['off ramp', 'right'], 21: ['off ramp', 'left'], 23: ['fork', 'right'], 24: ['fork', 'left'], 25: ['merge'], 26: ['roundabout'], 27: ['exit roundabout'] };
const vbase = () => (settings().endpoints?.valhalla || 'https://valhalla1.openstreetmap.de').replace(/\/+$/, '');
/** The car profile takes any street that is quick. The lorry profile, told it is the size of a car, keeps to bigger roads. */
const costing = (c: RouteChoice, big: boolean) => {
  const tolls = c.avoidTolls ? { use_tolls: 0, toll_booth_penalty: 3600, toll_booth_cost: 60 } : {};
  return big ? { costing: 'truck', costing_options: { truck: { height: 1.8, width: 1.9, length: 4.5, weight: 2.5, axle_load: 1.5, top_speed: 140, low_class_penalty: 200, service_penalty: 200, use_living_streets: 0, ...tolls } } }
    : { costing: 'auto', costing_options: { auto: tolls } };
};
async function vroutes(pts: LatLon[], alternates: number, c: RouteChoice, big: boolean): Promise<Route[]> {
    const j = await call(`${vbase()}/route`, { method: 'POST', body: JSON.stringify({ locations: pts.map((p, i) => { const h = i ? null : going(p); return { lat: p.lat, lon: p.lon, ...(h === null ? {} : { heading: h, heading_tolerance: 60 }) }; }), ...costing(c, big), units: 'kilometers', alternates: pts.length === 2 ? alternates : 0 }) });
    return [j.trip, ...(j.alternates ?? []).map((a: any) => a.trip)].map((t: any) => {
      const points: LatLon[] = [], steps: RouteStep[] = [];
      t.legs.forEach((leg: any, li: number) => {
        const shape = decodePolyline(leg.shape, 6), off = points.length ? points.length - 1 : 0;
        points.push(...(points.length ? shape.slice(1) : shape));
        const cum = cumulative(points);
        for (const m of leg.maneuvers) {
          const [type, modifier] = VT[m.type] ?? ['continue'], mid = type === 'arrive' && li < t.legs.length - 1;
          if (type === 'depart' && li > 0) continue;
          steps.push({ at: cum[off + m.begin_shape_index], type: mid ? 'waypoint' : type, modifier, exit: m.roundabout_exit_count, road: m.street_names?.[0], text: mid ? `Stop ${li + 1} is here` : m.instruction.replace(/\.$/, '') });
        }
      });
      return { ...finish('Valhalla', points, t.summary.length * 1000, t.summary.time, steps), toll: !!t.summary.has_toll };
    });
  }
const valhalla: Engine = {
  route: (pts, alternatives) => vroutes(pts, alternatives ? 2 : 0, NO_CHOICE, false),
  async matrix(pts, from) {
    const b = (settings().endpoints?.valhalla || 'https://valhalla1.openstreetmap.de').replace(/\/+$/, ''), l = pts.map((p) => ({ lat: p.lat, lon: p.lon }));
    const j = await call(`${b}/sources_to_targets`, { method: 'POST', body: JSON.stringify({ sources: from === undefined ? l : [l[from]], targets: l, costing: 'auto' }) });
    const g = (k: string, f: number) => j.sources_to_targets.map((row: any) => row.map((c: any) => (c[k] === null ? null : c[k] * f)));
    return { distance: g('distance', 1000), duration: g('time', 1) };
  },
};

const GS: Record<number, [string, string?]> = { [-98]: ['turn', 'uturn'], [-8]: ['turn', 'uturn'], [-7]: ['fork', 'left'], [-3]: ['turn', 'sharp left'], [-2]: ['turn', 'left'], [-1]: ['turn', 'slight left'], 0: ['continue'], 1: ['turn', 'slight right'], 2: ['turn', 'right'], 3: ['turn', 'sharp right'], 4: ['arrive'], 5: ['waypoint'], 6: ['roundabout'], 7: ['fork', 'right'], 8: ['turn', 'uturn'] };
const graphhopper: Engine = {
  async route(pts, alternatives) {
    const key = settings().keys?.graphhopper, b = (settings().endpoints?.graphhopper || 'https://graphhopper.com/api/1').replace(/\/+$/, '');
    if (!key && !settings().endpoints?.graphhopper) throw new Error('GraphHopper needs an API key. Add it in Settings, or choose OSRM.');
    const j = await call(`${b}/route?key=${encodeURIComponent(key ?? '')}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ points: pts.map((p) => [p.lon, p.lat]), profile: 'car', locale: 'en', points_encoded: true, ...(alternatives && pts.length === 2 ? { algorithm: 'alternative_route' } : {}) }) });
    return j.paths.map((r: any) => {
      const points = decodePolyline(r.points), cum = cumulative(points);
      return finish('GraphHopper', points, r.distance, r.time / 1000, r.instructions.map((s: any, i: number) => { const [type, modifier] = i === 0 ? ['depart'] : GS[s.sign] ?? ['continue']; return { at: cum[s.interval[0]], type, modifier, exit: s.exit_number, road: s.street_name || undefined, text: s.text }; }), r.description?.join(', '));
    });
  },
  // Its matrix is a paid feature, so distances come from OSRM.
  matrix: (p, f) => osrm.matrix(p, f),
};
const engine = (): Engine => ({ osrm, valhalla, graphhopper })[settings().routingProvider];

const choice = (): RouteChoice => settings().routeChoice ?? NO_CHOICE;
const picky = (c: RouteChoice) => c.avoidTolls || c.avoidNarrow || c.prefer === 'wide';
const bigger = (c: RouteChoice) => c.avoidNarrow || c.prefer === 'wide';

/** One route, the way this driver likes them. For trips, and for finding the way again during a drive. */
export async function getRoutes(pts: LatLon[], alternatives = true): Promise<Route[]> {
  const c = choice();
  if (!picky(c)) return engine().route(pts, alternatives);
  try { return await vroutes(pts, 0, c, bigger(c)); } catch { return engine().route(pts, alternatives); }
}
/** Two or three ways to get there, best first. `ignored`: the choices could not be applied. */
export async function planRoutes(pts: LatLon[]): Promise<{ routes: Route[]; ignored: boolean }> {
  const c = choice(), s = settings();
  if (!picky(c) && (s.routingProvider === 'graphhopper' || (s.routingProvider === 'osrm' && s.endpoints?.osrm))) return { routes: await engine().route(pts, true), ignored: false };
  let found: Route[];
  try { found = await vroutes(pts, 2, c, bigger(c)); } catch { return { routes: await engine().route(pts, true), ignored: picky(c) }; }
  // The other profile adds a choice when there are few, and lets the two be compared when bigger roads are wanted.
  if (bigger(c) || distinctRoutes(found).length < 3) { const more = await vroutes(pts, 0, c, !bigger(c)).catch(() => []); found = bigger(c) ? [found[0], ...more, ...found.slice(1)] : [...found, ...more]; }
  // Steering away from tolls can miss a quicker road that has none anyway, so the ordinary answers are looked through too.
  if (c.avoidTolls) { const usual = await vroutes(pts, 2, { ...c, avoidTolls: false }, bigger(c)).catch(() => []); found = [found[0], ...usual.filter((r) => !r.toll), ...found.slice(1)]; }
  let routes = distinctRoutes(found, 5);
  if (bigger(c)) routes = await withRoads(routes, 8000);
  return { routes: rankRoutes(routes, c).slice(0, 3), ignored: false };
}
/** Adds what kinds of road each route uses. Asks one at a time, as the public service requests; a route it cannot answer for stays as it was. */
export async function withRoads(routes: Route[], limit = 20000): Promise<Route[]> {
  const until = Date.now() + limit, out = [...routes];
  for (let i = 0; i < out.length; i++) {
    const r = out[i]; if (r.roads || r.provider !== 'Valhalla' || r.distance > 700000) continue;
    try {
      let f = roadFacts([]);
      for (let a = 0; a < r.points.length - 1;) { // the service takes up to 200 km at a time
        let b = a + 1; while (b < r.points.length - 1 && r.cum[b + 1] - r.cum[a] < 150000) b++;
        const left = until - Date.now(); if (left < 200) throw new Error('late');
        const q = await fetch(`${vbase()}/trace_attributes`, { method: 'POST', signal: AbortSignal.timeout(left), body: JSON.stringify({ encoded_polyline: encodePolyline(r.points.slice(a, b + 1), 6), costing: 'auto', shape_match: 'walk_or_snap', units: 'kilometers', filters: { action: 'include', attributes: ['edge.length', 'edge.road_class', 'edge.lane_count', 'edge.use', 'edge.toll'] } }) });
        if (!q.ok) throw new Error(String(q.status));
        f = roadFacts((await q.json()).edges ?? [], f); a = b;
      }
      if (Math.abs(f.total - r.distance) < r.distance * 0.1 + 200) out[i] = { ...r, roads: f }; // matched to other roads: say nothing
    } catch { /* the route is good without it */ }
  }
  return out;
}
export const getMatrix = (pts: LatLon[]) => engine().matrix(pts);

const cache = new Map<string, number | null>();
/** Road distance from one place to many, in batches the public servers accept. null = no road. */
export async function roadDistances(from: LatLon, to: (LatLon & { id: string })[]): Promise<Record<string, number | null>> {
  const k = (id: string) => `${from.lat.toFixed(3)},${from.lon.toFixed(3)}:${id}`;
  const need = to.filter((p) => !cache.has(k(p.id)));
  for (let i = 0; i < need.length; i += 80) {
    const part = need.slice(i, i + 80), m = await engine().matrix([from, ...part], 0);
    part.forEach((p, j) => cache.set(k(p.id), m.distance[0][j + 1]));
  }
  return Object.fromEntries(to.map((p) => [p.id, cache.get(k(p.id)) ?? null]));
}
export const routeBounds = (r: Route) => bboxOf(r.points)!;
