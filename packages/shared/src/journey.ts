import type { LatLon, Stop, Track, TrackPoint } from './types.ts';
import { bboxOf, haversine, stableId } from './geo.ts';

/** Fixes worse than this are kept in the archive but not used for distance, stops or speed. */
export const MAX_USABLE_ACCURACY = 60;

/** Drops impossible jumps and coarse fixes. The raw recording itself is never altered. */
export function usablePoints(points: TrackPoint[]): TrackPoint[] {
  const out: TrackPoint[] = [];
  for (const p of points) {
    if (p.acc !== null && p.acc > MAX_USABLE_ACCURACY) continue;
    const prev = out.at(-1);
    if (prev) {
      const dt = (p.t - prev.t) / 1000;
      if (dt <= 0) continue;
      const v = haversine(prev, p) / dt;
      // Faster than 70 m/s and the receiver's own speed disagrees: a GPS jump, not an aeroplane.
      if (v > 70 && (p.speed === null || p.speed < v / 2) && dt < 120) continue;
    }
    out.push(p);
  }
  return out;
}

export interface JourneyStats { distance: number; movingMs: number; maxSpeed: number }

export function journeyStats(points: TrackPoint[]): JourneyStats {
  const pts = usablePoints(points);
  let distance = 0, movingMs = 0, maxSpeed = 0;
  let anchor = pts[0];
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i], step = haversine(anchor, p);
    // Standing still, GPS wanders a few metres; only count real displacement.
    if (step >= Math.max(8, (p.acc ?? 10) * 0.6)) {
      distance += step;
      const dt = p.t - anchor.t;
      movingMs += Math.min(dt, (step / 1.2) * 1000); // slower than walking pace = partly waiting
      anchor = p;
    } else if (p.t - anchor.t > 30000) anchor = { ...anchor, t: p.t };
    if (p.speed !== null && (p.acc === null || p.acc <= 25)) maxSpeed = Math.max(maxSpeed, p.speed);
  }
  return { distance, movingMs, maxSpeed };
}

export interface DetectedStay extends LatLon { arriveAt: number; departAt: number }

/** Finds periods of at least minMs spent within radius metres. */
export function detectStays(points: TrackPoint[], minMs: number, radius = 70): DetectedStay[] {
  const pts = usablePoints(points), out: DetectedStay[] = [];
  let i = 0;
  while (i < pts.length) {
    let j = i + 1, lat = pts[i].lat, lon = pts[i].lon, n = 1;
    while (j < pts.length && haversine({ lat, lon }, pts[j]) <= radius) {
      n++; lat += (pts[j].lat - lat) / n; lon += (pts[j].lon - lon) / n; j++;
    }
    // A recorder that sleeps while parked leaves a gap: the next fix is far away, but time passed here.
    let depart = pts[j - 1].t;
    if (j < pts.length && pts[j].t - depart > minMs && haversine({ lat, lon }, pts[j]) < 2500) depart = pts[j].t;
    if (depart - pts[i].t >= minMs) { out.push({ lat, lon, arriveAt: pts[i].t, departAt: depart }); i = j; }
    else i++;
  }
  return out;
}

export function buildStops(track: Track, points: TrackPoint[], minMs: number): Stop[] {
  const stays = detectStays(points, minMs);
  const pts = usablePoints(points), last = pts.at(-1);
  const stops: Stop[] = stays.map((s) => ({
    id: stableId(`${track.id}:${s.arriveAt}`), trackId: track.id, lat: s.lat, lon: s.lon,
    arriveAt: s.arriveAt, departAt: s.departAt, tzOffset: track.tzOffset,
  }));
  // The end of a journey is an arrival too. Its departure is filled in by linkStops when the next one begins.
  if (last && track.endedAt) {
    const tail = stops.at(-1);
    if (tail && haversine(tail, last) < 150 && last.t - tail.departAt! < 60000) tail.departAt = null;
    else stops.push({ id: stableId(`${track.id}:end`), trackId: track.id, lat: last.lat, lon: last.lon, arriveAt: last.t, departAt: null, tzOffset: track.tzOffset });
  }
  return stops;
}

/** Closes an open stop once the next journey starts from the same place. Returns only the stops that changed. */
export function linkStops(stops: Stop[], tracks: Track[]): Stop[] {
  const starts = tracks.filter((t) => t.pointCount > 0 || t.status === 'recording').sort((a, b) => a.startedAt - b.startedAt);
  const changed: Stop[] = [];
  for (const s of stops) {
    if (s.departAt !== null) continue;
    const next = starts.find((t) => t.startedAt > s.arriveAt && t.id !== s.trackId);
    // Only when it left from here. If the recorder was off in between, the departure stays unknown.
    if (next?.start && haversine(next.start, s) < 500) changed.push({ ...s, departAt: next.startedAt });
  }
  return changed;
}

/** Local calendar day of an instant, as YYYY-MM-DD, in the timezone it was recorded in. */
export function dayKey(t: number, tzOffset: number): string {
  return new Date(t + tzOffset * 60000).toISOString().slice(0, 10);
}

export function trackDays(t: Track): string[] {
  const first = dayKey(t.startedAt, t.tzOffset), last = dayKey(t.endedAt ?? t.startedAt, t.tzOffset);
  const out = [first];
  for (let d = first; d < last && out.length < 400;) { d = new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10); out.push(d); }
  return out;
}

export interface Visit { arriveAt: number; departAt: number | null; tzOffset: number; stopId: string }

/** Every recorded stop at this place: linked to it by the user, or within radius metres. */
export function visitsOf(place: LatLon & { id: string }, stops: Stop[], radius = 120): Visit[] {
  return stops
    .filter((s) => s.poiId === place.id || (!s.poiId && haversine(s, place) <= radius))
    .sort((a, b) => b.arriveAt - a.arriveAt)
    .map((s) => ({ arriveAt: s.arriveAt, departAt: s.departAt, tzOffset: s.tzOffset, stopId: s.id }));
}

/** On foot or not, from the usual and the highest speed. Slow traffic still has quicker moments. */
export const onFoot = (t: { distance: number; movingMs: number; maxSpeed: number }) => t.movingMs > 0 && t.distance / (t.movingMs / 1000) < 2.5 && t.maxSpeed < 4.5;

export const emptyTrackStats = { distance: 0, movingMs: 0, maxSpeed: 0, pointCount: 0 };

export function finishTrack(track: Track, points: TrackPoint[]): Track {
  const last = points.at(-1), usable = usablePoints(points);
  const ll = (p?: TrackPoint) => p && { lat: p.lat, lon: p.lon };
  return {
    ...track, ...journeyStats(points), pointCount: points.length, bbox: bboxOf(usable), start: ll(usable[0]), end: ll(usable.at(-1)),
    endedAt: last ? last.t : track.endedAt ?? track.startedAt, status: 'done',
  };
}

/**
 * Turns a closed recording into a finished journey with its stops. Running it again gives the same ids,
 * and anything the user added to a stop (name, address, linked place) is kept.
 */
export function processTrack(track: Track, points: TrackPoint[], minStopMs: number, existing: Stop[] = []): { track: Track; stops: Stop[] } {
  const done = finishTrack(track, points);
  const stops = buildStops(done, points, minStopMs).map((s) => {
    const old = existing.find((e) => e.id === s.id);
    return old ? { ...old, ...s, departAt: s.departAt ?? old.departAt } : s;
  });
  // The recorder waits a while before deciding a journey is over; the journey ended on arrival, not then.
  const last = stops.at(-1);
  if (last && last.departAt === null && last.arriveAt > done.startedAt) done.endedAt = last.arriveAt;
  return { track: done, stops };
}

/**
 * Decides, fix by fix, when a journey starts and ends. The Android service carries the same rules in
 * JourneySegmenter.java; keep the two in step.
 */
export class Segmenter {
  private anchor: LatLon | null = null;
  private anchorT = 0;
  active: boolean;
  setSplit(ms: number) { this.splitMs = ms; }
  constructor(private splitMs: number, active = false, private radius = 100) { this.active = active; }

  feed(p: TrackPoint): 'start' | 'record' | 'end' | 'idle' {
    if (p.acc !== null && p.acc > MAX_USABLE_ACCURACY) return this.active ? 'record' : 'idle';
    if (!this.anchor) { this.anchor = p; this.anchorT = p.t; if (this.active) return 'record'; return 'idle'; }
    const moved = haversine(this.anchor, p) > Math.max(this.radius, (p.acc ?? 0) * 2);
    if (moved) {
      this.anchor = p; this.anchorT = p.t;
      if (!this.active) { this.active = true; return 'start'; }
      return 'record';
    }
    if (this.active && p.t - this.anchorT >= this.splitMs) { this.active = false; return 'end'; }
    return this.active ? 'record' : 'idle';
  }
}

/** Lets through only readings of real movement: standing still is told by the gap. MoveFilter.java carries the same rules. */
export class MoveFilter {
  private last: LatLon | null = null;
  accept(p: TrackPoint): boolean {
    const acc = p.acc ?? 0, moving = !this.last || (p.speed !== null && p.speed > 0.8 && acc <= 30) || haversine(this.last, p) > Math.max(12, acc);
    if (moving) this.last = p;
    return moving;
  }
}

/** Median of recent readings: one wild value cannot move the needle. */
export class SpeedFilter {
  private buf: { t: number; v: number }[] = [];
  /** Returns m/s, or null when there is nothing trustworthy to show. */
  push(t: number, speed: number | null, acc: number | null): number | null {
    if (speed !== null && speed >= 0 && speed < 400 && (acc === null || acc <= 40)) this.buf.push({ t, v: speed });
    this.buf = this.buf.filter((x) => t - x.t <= 5000).slice(-3);
    if (!this.buf.length) return null;
    const s = this.buf.map((x) => x.v).sort((a, b) => a - b), v = s[s.length >> 1];
    return v < 0.6 ? 0 : v;
  }
}

/** Position along a recording at time t, for replay. */
export function sampleTrack(points: TrackPoint[], t: number): { point: LatLon; index: number; speed: number | null; heading: number | null } | null {
  if (!points.length) return null;
  let lo = 0, hi = points.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (points[mid].t <= t) lo = mid; else hi = mid - 1; }
  const a = points[lo], b = points[Math.min(lo + 1, points.length - 1)];
  const f = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
  return { point: { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f }, index: lo, speed: a.speed, heading: a.heading };
}
