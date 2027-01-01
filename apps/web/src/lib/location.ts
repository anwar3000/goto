import { create } from 'zustand';
import { SpeedFilter, type TrackPoint } from '@goto/shared';
import { isNative, native } from './native.ts';

export type GpsStatus = 'off' | 'searching' | 'good' | 'poor' | 'denied' | 'unavailable';
interface LocState { fix: TrackPoint | null; status: GpsStatus; speed: number | null }
export const useLoc = create<LocState>(() => ({ fix: null, status: 'off', speed: null }));

const listeners = new Set<(p: TrackPoint) => void>();
export const onFix = (f: (p: TrackPoint) => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const filter = new SpeedFilter();
let watch: number | null = null, stale: ReturnType<typeof setInterval> | null = null, started = false, arrived = 0;

function take(p: TrackPoint) {
  arrived = Date.now();
  // Where this is on the route is worked out first, so the map shows this reading and not the one before.
  listeners.forEach((f) => { try { f(p); } catch (e) { console.error(e); } });
  useLoc.setState({ fix: p, speed: filter.push(p.t, p.speed, p.acc), status: p.acc !== null && p.acc > 40 ? 'poor' : 'good' });
}

export async function startLocation(): Promise<void> {
  if (started) return;
  started = true;
  useLoc.setState({ status: 'searching' });
  // A reading that stopped updating is not a reading: clear the speed rather than leave a stale number up.
  stale ??= setInterval(() => { if (useLoc.getState().fix && Date.now() - arrived > 12000 && ['good', 'poor'].includes(useLoc.getState().status)) useLoc.setState({ status: 'searching', speed: null }); }, 3000);
  if (isNative) {
    if (!(await native.requestLocation()).granted) { started = false; useLoc.setState({ status: 'denied' }); return; }
    await native.addListener('location', take);
    await native.startLocation();
    return;
  }
  if (!navigator.geolocation) { useLoc.setState({ status: 'unavailable' }); return; }
  watch = navigator.geolocation.watchPosition(
    ({ coords: c, timestamp }) => take({ t: Math.round(timestamp), lat: c.latitude, lon: c.longitude, speed: c.speed, heading: Number.isFinite(c.heading) ? c.heading : null, acc: c.accuracy, alt: c.altitude }),
    (e) => {
      if (e.code === e.PERMISSION_DENIED) { useLoc.setState({ status: 'denied', speed: null }); if (watch !== null) navigator.geolocation.clearWatch(watch); started = false; }
      else useLoc.setState({ status: 'searching', speed: null });
    },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
  );
}

/** A fix from the last few seconds, waiting for one if needed. */
export function freshFix(maxAgeMs = 10000, waitMs = 15000): Promise<TrackPoint> {
  const cur = useLoc.getState();
  if (cur.fix && Date.now() - arrived < maxAgeMs) return Promise.resolve(cur.fix);
  if (cur.status === 'denied') return Promise.reject(new Error('GoTo is not allowed to use your location. Turn it on in the app permissions, or pick the spot on the map.'));
  void startLocation();
  return new Promise((ok, no) => {
    const off = onFix((p) => { off(); clearTimeout(timer); ok(p); });
    const timer = setTimeout(() => { off(); no(new Error('No GPS signal yet. Try again in the open, or pick the spot on the map.')); }, waitMs);
  });
}
