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
