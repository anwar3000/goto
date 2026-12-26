import { bboxOf, cumulative, decodePolyline, instructionText, type LatLon, type Route, type RouteStep } from '@goto/shared';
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

const osrm: Engine = {
  async route(pts, alternatives) {
    const b = (settings().endpoints?.osrm || 'https://routing.openstreetmap.de/routed-car').replace(/\/+$/, '');
    const j = await call(`${b}/route/v1/driving/${pts.map(ll).join(';')}?overview=full&geometries=polyline&steps=true&alternatives=${alternatives && pts.length === 2 ? 3 : 'false'}`);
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
const valhalla: Engine = {
  async route(pts, alternatives) {
    const b = (settings().endpoints?.valhalla || 'https://valhalla1.openstreetmap.de').replace(/\/+$/, '');
    const j = await call(`${b}/route`, { method: 'POST', body: JSON.stringify({ locations: pts.map((p) => ({ lat: p.lat, lon: p.lon })), costing: 'auto', units: 'kilometers', alternates: alternatives && pts.length === 2 ? 2 : 0 }) });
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
      return finish('Valhalla', points, t.summary.length * 1000, t.summary.time, steps);
    });
  },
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

export const getRoutes = (pts: LatLon[], alternatives = true) => engine().route(pts, alternatives);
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
