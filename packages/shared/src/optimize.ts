import type { LatLon } from './types.ts';
import { haversine } from './geo.ts';

/**
 * Best visiting order for an open path that starts at index 0. With fixedEnd the last stop stays last.
 * cost[i][j] is travel time or distance from i to j; asymmetric matrices are fine.
 */
export function optimizeOrder(cost: number[][], fixedEnd = false): number[] {
  const n = cost.length;
  if (n < 3) return cost.map((_, i) => i);
  const lastFree = fixedEnd ? n - 2 : n - 1;
  const left = new Set(Array.from({ length: lastFree }, (_, i) => i + 1));
  let order = [0];
  while (left.size) {
    const from = order.at(-1)!;
    let best = -1;
    for (const j of left) if (best < 0 || cost[from][j] < cost[from][best]) best = j;
    order.push(best); left.delete(best);
  }
  if (fixedEnd) order.push(n - 1);
  const total = (o: number[]) => o.slice(1).reduce((s, x, i) => s + cost[o[i]][x], 0);
  let best = total(order), improved = true;
  for (let guard = 0; improved && guard < 60; guard++) {
    improved = false;
    for (let i = 1; i <= lastFree; i++) for (let j = 1; j <= lastFree; j++) {
      if (i === j) continue;
      const moved = order.slice(); moved.splice(j, 0, ...moved.splice(i, 1)); // relocate one stop
      const cands = [moved];
      if (j > i) cands.push([...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)]); // reverse a run
      for (const c of cands) { const t = total(c); if (t < best - 1e-6) { best = t; order = c; improved = true; } }
    }
  }
  return order;
}

export const straightLineMatrix = (pts: LatLon[]): number[][] => pts.map((a) => pts.map((b) => haversine(a, b)));
