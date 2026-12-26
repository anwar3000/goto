import { create } from 'zustand';
import { formatDistance, haversine, joinAt, joinRoutes, retraceRoute, routeFrom, routeProgress, type LatLon, type NavHistory, type Progress, type Route, type TrackPoint } from '@goto/shared';
import { isNative, native } from '../lib/native.ts';
import { onFix, useLoc } from '../lib/location.ts';
import { getRoutes, planRoutes, withRoads } from '../lib/routing.ts';
import { startRecording, useRec } from '../lib/recorder.ts';
import { patch, save, settings } from './data.ts';
import { toast, ui, useUi } from './ui.ts';

type Dest = LatLon & { name: string; poiId?: string };
interface NavState { route: Route | null; to: Dest | null; via: (LatLon & { name: string })[]; progress: Progress | null; rerouting: boolean; arrived: boolean; historyId: string }
export const useNav = create<NavState>(() => ({ route: null, to: null, via: [], progress: null, rerouting: false, arrived: false, historyId: '' }));

let off: (() => void) | null = null, strayed = 0, lastReroute = 0, spoken = '', lock: { release(): Promise<void> } | null = null;

export function say(text: string) {
  if (!settings().voice) return;
  if (isNative) { void native.speak({ text }); return; }
  if ('speechSynthesis' in window) { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(text)); }
}
async function awake(on: boolean) {
  if (isNative) return void native.keepAwake({ on });
  try { if (on) lock = await (navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen') ?? null; else { await lock?.release(); lock = null; } } catch { /* not supported or refused: the screen just sleeps as usual */ }
}

/** Shows ways to get there. Nothing starts until the driver presses Start. */
export async function planDrive(to: Dest, via: (LatLon & { name: string })[] = [], from?: LatLon): Promise<void> {
  const start = from ?? useLoc.getState().fix;
  if (!start) throw new Error('Waiting for your GPS position. Try again when the blue dot appears.');
  const { routes, ignored } = await planRoutes([start, ...via, to]);
  ui({ routes: { routes, sel: 0, to, via, from, ignored }, poiId: null, found: [], snap: 1, follow: false });
  if (routes.every((r) => r.roads)) return;
  const more = await withRoads(routes), now = useUi.getState().routes; // the routes show at once, what they are like follows
  if (now?.routes === routes) ui({ routes: { ...now, routes: more } });
}
/** Back along a recorded journey to where it began, with the usual routes there as the alternative. */
export async function planBack(recorded: TrackPoint[], name = 'where you started'): Promise<void> {
  const path = retraceRoute(recorded);
  if (!path) throw new Error('This journey is too short to follow back.');
  await planPath(path, { ...path.points[path.points.length - 1], name });
}
async function planPath(path: Route, to: Dest): Promise<void> {
  const fix = useLoc.getState().fix;
  if (!fix) throw new Error('Waiting for your GPS position. Try again when the blue dot appears.');
  const j = joinAt(path, fix), rest = routeFrom(path, j.along);
  if (rest.distance < 60) throw new Error('You are already where this journey started.');
  let mine = rest;
  if (j.off > 150) try { mine = joinRoutes((await getRoutes([fix, rest.points[0]], false))[0], rest); } catch { throw new Error(`This path is ${formatDistance(j.off, settings().units)} away, and the road to it could not be loaded.`); }
  ui({ routes: { routes: [mine], sel: 0, to, via: [], path }, poiId: null, found: [], replay: null, stats: false, section: 'map', snap: 1, follow: false });
  // The recorded path needs no connection. The others join the list if they can be had.
  const usual = await planRoutes([fix, to]).then((r) => r.routes.slice(0, 2), () => [] as Route[]), now = useUi.getState().routes;
  if (now?.routes[0] !== mine || !usual.length) return;
  const all = [mine, ...usual]; ui({ routes: { ...now, routes: all } });
  const more = await withRoads(all), then = useUi.getState().routes;
  if (then?.routes === all) ui({ routes: { ...then, routes: more } });
}
/** The same trip again, after changing what kind of route is wanted. The old routes stay in view until then. */
export async function replan(): Promise<void> {
  const r = useUi.getState().routes; if (!r) return;
  ui({ routes: { ...r, busy: true } });
  try { await (r.path ? planPath(r.path, r.to) : planDrive(r.to, r.via, r.from)); } catch (e) { const now = useUi.getState().routes; if (now) ui({ routes: { ...now, busy: false } }); throw e; }
}
/** Other ways to the same place, during a drive. Guidance goes on along the old one until another is chosen. */
export async function otherRoutes(): Promise<void> {
  const { route, to, via, progress } = useNav.getState();
  if (route?.back && to) await planPath(routeFrom(route, progress?.along ?? 0), to);
  else if (route && to) await planDrive(to, via.filter((v) => routeProgress(route, v).along > (progress?.along ?? 0)));
}
export function takeRoute(): void {
  const r = useUi.getState().routes; if (!r) return;
  strayed = 0; spoken = '';
  useNav.setState({ route: r.routes[r.sel], to: r.to, via: r.via, progress: null, arrived: false });
  ui({ routes: null, snap: 0, section: 'map', follow: true });
  const f = useLoc.getState().fix; if (f) step(f);
}

export async function startDrive(record: boolean): Promise<void> {
  const r = useUi.getState().routes;
  if (!r) return;
  if (useNav.getState().route) stopDrive();
  const h: NavHistory = { id: crypto.randomUUID(), name: r.to.name, lat: r.to.lat, lon: r.to.lon, poiId: r.to.poiId, startedAt: Date.now(), distance: r.routes[r.sel].distance };
  useNav.setState({ route: r.routes[r.sel], to: r.to, via: r.via, progress: null, arrived: false, rerouting: false, historyId: h.id });
  ui({ routes: null, found: [], foundSel: null, navSel: null, snap: 0, section: 'map', follow: true });
  strayed = 0; spoken = '';
  off?.(); off = onFix(step);
  const f = useLoc.getState().fix; if (f) step(f);
  void awake(true);
  say(`Starting. ${r.routes[r.sel].steps[0]?.text ?? ''}`);
  await save('nav', h);
  if (record && !useRec.getState().trackId) await startRecording(true);
}
let stopped: NavState | null = null;
export function stopDrive(arrived = false) {
  const n = useNav.getState();
  stopped = n;
  off?.(); off = null;
  void awake(false);
  if (n.historyId) void patch('nav', n.historyId, { endedAt: Date.now(), arrived });
  useNav.setState({ route: null, to: null, via: [], progress: null, arrived: false });
  ui({ navSel: null, navSearch: false, routes: null, shared: null, found: [], foundSel: null });
}

/** Takes navigation up again where it was stopped. */
export function resumeDrive() {
  if (!stopped?.route || useNav.getState().route) return;
  useNav.setState({ ...stopped, rerouting: false });
  strayed = 0; spoken = '';
  ui({ routes: null, found: [], foundSel: null, poiId: null, snap: 0, section: 'map', follow: true });
  off?.(); off = onFix(step);
  const f = useLoc.getState().fix; if (f) step(f);
  void awake(true);
  if (stopped.historyId) void patch('nav', stopped.historyId, { endedAt: undefined });
}

function step(p: TrackPoint) {
  const { route, to, progress, arrived, rerouting } = useNav.getState();
  if (!route || !to || arrived || (p.acc !== null && p.acc > 60)) return;
  const pr = routeProgress(route, p, progress?.along ?? 0);
  useNav.setState({ progress: pr });
  // A path that ends where it begins would be over at once if being near the end were enough.
  if ((!route.back && haversine(p, to) < 40) || (pr.remaining < 25 && pr.offRoute < 40)) {
    say(`You have arrived at ${to.name}`);
    useNav.setState({ arrived: true });
    void patch('nav', useNav.getState().historyId, { endedAt: Date.now(), arrived: true });
    return;
  }
  strayed = pr.offRoute > Math.max(45, (p.acc ?? 0) * 1.5) ? strayed + 1 : 0;
  if (strayed >= 4 && !rerouting && Date.now() - lastReroute > 10000) void reroute(p, to);
  if (pr.next && strayed === 0) {
    const v = p.speed ?? 10, near = pr.toNext < Math.max(40, v * 5), far = pr.toNext < Math.max(300, v * 25);
    const key = `${Math.round(pr.next.at)}:${near ? 'now' : far ? 'soon' : ''}`;
    if ((near || far) && key !== spoken) { spoken = key; say(near ? pr.next.text : `In ${formatDistance(pr.toNext, settings().units).replace('km', 'kilometres').replace(/ m$/, ' metres')}, ${pr.next.text}`); }
  }
}

/** Heads for another place, or calls there on the way, without stopping. The old plan stays until the new road is known. */
export async function changeDrive(place: Dest, onTheWay: boolean): Promise<void> {
  const old = useNav.getState(), p = useLoc.getState().fix;
  if (!old.route || !old.to || !p || old.rerouting) return;
  useNav.setState({ rerouting: true });
  try {
    const left = old.via.filter((v) => routeProgress(old.route!, v).along > (old.progress?.along ?? 0));
    const to = onTheWay ? old.to : place, via = onTheWay ? [place, ...left] : [], [route] = await getRoutes([p, ...via, to], false);
    if (!useNav.getState().route) return; // stopped meanwhile
    let historyId = old.historyId;
    if (!onTheWay) {
      await patch('nav', old.historyId, { endedAt: Date.now(), arrived: old.arrived });
      const h: NavHistory = { id: crypto.randomUUID(), name: to.name, lat: to.lat, lon: to.lon, poiId: to.poiId, startedAt: Date.now(), distance: route.distance };
      await save('nav', h); historyId = h.id;
    }
    strayed = 0; spoken = '';
    useNav.setState({ route, to, via, progress: null, arrived: false, historyId });
    ui({ navSel: null, follow: true });
    step(useLoc.getState().fix ?? p);
    say(onTheWay ? `Stopping at ${place.name} first.` : `Now going to ${place.name}.`);
    const back = old.to;
    toast(onTheWay ? `${place.name} added as a stop` : `Now going to ${place.name}`, 'ok', { label: onTheWay ? 'Remove' : `Back to ${back.name.slice(0, 18)}`, run: () => void changeDriveBack(back, left) });
  } finally { useNav.setState({ rerouting: false }); }
}
async function changeDriveBack(to: Dest, via: NavState['via']) {
  const p = useLoc.getState().fix;
  if (!p || !useNav.getState().route) return;
  try { const [route] = await getRoutes([p, ...via, to], false); strayed = 0; spoken = ''; useNav.setState({ route, to, via, progress: null, arrived: false }); step(p); } catch (e) { toast((e as Error).message, 'error'); }
}

async function reroute(p: TrackPoint, to: Dest) {
  lastReroute = Date.now(); useNav.setState({ rerouting: true });
  try {
    const { via, route, progress } = useNav.getState();
    if (route?.back) { // back onto the recorded path a little further on, not off to the quickest road
      const total = route.cum[route.cum.length - 1], on = joinAt(route, p, Math.min(total, progress?.along ?? 0)).along, rest = routeFrom(route, Math.min(Math.max(on, total - 1), on + 300)), [lead] = await getRoutes([p, rest.points[0]], false);
      if (useNav.getState().route === route) { strayed = 0; spoken = ''; useNav.setState({ route: joinRoutes(lead, rest), progress: null }); say('Leading you back to your path.'); step(useLoc.getState().fix ?? p); }
      return;
    }
    const left = via.filter((v) => haversine(v, p) > 300 && (!route || routeProgress(route, v).along > (useNav.getState().progress?.along ?? 0)));
    const [r] = await getRoutes([p, ...left, to], false);
    if (useNav.getState().route) { strayed = 0; spoken = ''; useNav.setState({ route: r, via: left, progress: null }); say('New route.'); step(useLoc.getState().fix ?? p); }
  } catch { toast('You left the route and a new one could not be loaded. Still showing the old route.', 'error'); } finally { useNav.setState({ rerouting: false }); }
}

/** No question asked, since the driver may be moving; a mistaken tap is undone from the message. */
export function stopNavigation() {
  const arrived = useNav.getState().arrived;
  stopDrive(arrived);
  toast(`Navigation stopped.${useRec.getState().trackId ? ' Your journey is still being recorded.' : ''}`, 'info', arrived ? undefined : { label: 'Resume', run: resumeDrive });
}
