import { create } from 'zustand';
import { bearing, distinctRoutes, formatDistance, haversine, joinAt, joinRoutes, retraceRoute, routeFrom, routePiece, routeProgress, spokenGuide, viaMarks, type LatLon, type NavHistory, type Progress, type Route, type Told, type TrackPoint } from '@goto/shared';
import { isNative, native } from '../lib/native.ts';
import { onFix, useLoc } from '../lib/location.ts';
import { getRoutes, planRoutes, withRoads } from '../lib/routing.ts';
import { startRecording, useRec } from '../lib/recorder.ts';
import { patch, save, settings } from './data.ts';
import { toast, ui, useUi } from './ui.ts';

/** `as`: what to call it in the history, when the name shown may not be kept. */
type Dest = LatLon & { name: string; poiId?: string; as?: string };
/** Another way to the same place that can still be taken from here, with what is left of it. */
export interface Alt { route: Route; ms: number; m: number }
interface NavState { alts: Alt[]; route: Route | null; to: Dest | null; via: (LatLon & { name: string })[]; progress: Progress | null; rerouting: boolean; arrived: boolean; historyId: string; /** where the preview is, while one plays: not where the phone is */ demo: TrackPoint | null }
export const useNav = create<NavState>(() => ({ alts: [], route: null, to: null, via: [], progress: null, rerouting: false, arrived: false, historyId: '', demo: null }));

/** The stops still to come, by how far along the route they lie. */
export const viasAhead = (route: Route, via: NavState['via'], along: number) => { const at = viaMarks(route, via); return via.flatMap((v, i) => (at[i] > along + 30 ? [{ ...v, at: at[i], n: i + 1 }] : [])); };
let off: (() => void) | null = null, strayed = 0, lastReroute = 0, told: Told | null = null, intro = '', furthest = 0, lock: { release(): Promise<void> } | null = null;

export function say(text: string) {
  if (!settings().voice) return;
  if (isNative) { void native.speak({ text }); return; }
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = 'en';
  if (!speechSynthesis.speaking && !speechSynthesis.pending) { speechSynthesis.speak(u); return; }
  speechSynthesis.cancel(); setTimeout(() => speechSynthesis.speak(u), 80); // Chrome drops what is said in the same moment as cancel()
}
/** A silent phone is worth a word on the screen: once per drive. */
let warned = false;
if (isNative) void native.addListener('voice', ({ problem }) => {
  if (warned) return; warned = true;
  if (problem === 'volume') toast('Directions are silent: the media volume is at zero.', 'error');
  else toast('This phone has no working voice, so directions are not spoken.', 'error', { label: 'Voice settings', run: () => void native.voiceSettings() });
});
/** A clean start on a new route. What is given is said together with the first direction, so neither cuts the other off. */
function afresh(first = '') { strayed = 0; told = null; furthest = 0; intro = first; }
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
  ui({ altsOpen: false });
  if (route?.back && to) await planPath(routeFrom(route, progress?.along ?? 0), to);
  else if (route && to) await planDrive(to, viasAhead(route, via, progress?.along ?? 0));
}
const altOf = (route: Route): Alt => ({ route, ms: route.duration * 1000, m: route.distance });
const others = (r: { routes: Route[]; sel: number }): Alt[] => r.routes.filter((_, i) => i !== r.sel).map(altOf);
/** One touch: sets off on the best way, with the other ways offered beside it. */
export async function driveNow(to: Dest, record: boolean): Promise<void> {
  const fix = useLoc.getState().fix;
  if (!fix) throw new Error('Waiting for your GPS position. Try again when the blue dot appears.');
  const { routes, ignored } = await planRoutes([fix, to]);
  ui({ routes: { routes, sel: 0, to, via: [], ignored }, poiId: null });
  await startDrive(record);
  if (ignored) toast('Your route choices could not be applied just now. This is the ordinary route.', 'info');
}
/** Changes to one of the ways on offer. The one left stays on offer while it can still be reached. */
export function switchTo(alt: Alt): void {
  const old = useNav.getState(); if (!old.route || old.demo || !old.alts.includes(alt)) return;
  afresh('Route changed.');
  const back = altOf(old.route);
  useNav.setState({ route: alt.route, progress: null, alts: [back, ...old.alts.filter((a) => a !== alt)] });
  const f = useLoc.getState().fix; if (f) step(f);
  ui({ altsOpen: false, follow: true });
}
let looked = 0;
/** Ways already driven past are dropped, so what is offered can always still be taken. */
function pruneAlts(p: TrackPoint) {
  const { alts } = useNav.getState(), reach = Math.max(120, (p.acc ?? 0) * 2);
  if (alts.length) useNav.setState({ alts: alts.flatMap((a) => { const x = routeProgress(a.route, p); return x.offRoute < reach && x.remaining > 200 ? [{ ...a, ms: x.remainingMs, m: x.remaining }] : []; }) });
}
/** Shows the other ways when asked. Those known from the start of the drive appear at once; further on they are looked up again. */
export async function showAlts(): Promise<void> {
  const { alts, route, to, via, progress } = useNav.getState(), p = useLoc.getState().fix; if (!route || !to || !p) return;
  ui({ altsOpen: true, navSel: null, section: 'map', stats: false });
  const along = progress?.along ?? 0; if (alts.length && Math.abs(along - looked) < 5000) return;
  const { routes } = await planRoutes([p, ...viasAhead(route, via, along), to]), now = useNav.getState();
  if (now.route !== route) return;
  looked = along; useNav.setState({ alts: distinctRoutes([routeFrom(route, now.progress?.along ?? 0), ...routes]).slice(1).map(altOf) });
  if (!useNav.getState().alts.length) { ui({ altsOpen: false }); toast('There is no other sensible way from here.', 'info'); }
}
export function takeRoute(): void {
  const r = useUi.getState().routes; if (!r) return;
  afresh('Route changed.');
  looked = 0; useNav.setState({ route: r.routes[r.sel], alts: others(r), to: r.to, via: r.via, progress: null, arrived: false });
  ui({ routes: null, snap: 0, section: 'map', follow: true });
  const f = useLoc.getState().fix; if (f) step(f);
}

export async function startDrive(record: boolean): Promise<void> {
  const r = useUi.getState().routes;
  if (!r) return;
  if (useNav.getState().route) stopDrive();
  const h: NavHistory = { id: crypto.randomUUID(), name: r.to.as ?? r.to.name, lat: r.to.lat, lon: r.to.lon, poiId: r.to.poiId, startedAt: Date.now(), distance: r.routes[r.sel].distance };
  looked = 0; useNav.setState({ route: r.routes[r.sel], alts: others(r), to: r.to, via: r.via, progress: null, arrived: false, rerouting: false, historyId: h.id });
  ui({ routes: null, found: [], foundSel: null, navSel: null, altsOpen: false, snap: 0, section: 'map', follow: true });
  afresh(r.routes[r.sel].steps[0] ? `${r.routes[r.sel].steps[0].text.replace(/\.$/, '')}.` : 'Starting.'); warned = false;
  off?.(); off = onFix(step);
  void awake(true);
  const f = useLoc.getState().fix; if (f) step(f);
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
  useNav.setState({ route: null, alts: [], to: null, via: [], progress: null, arrived: false });
  ui({ navSel: null, navSearch: false, altsOpen: false, routes: null, shared: null, found: [], foundSel: null });
}

/** Takes navigation up again where it was stopped. */
export function resumeDrive() {
  if (!stopped?.route || useNav.getState().route) return;
  useNav.setState({ ...stopped, rerouting: false });
  afresh();
  ui({ routes: null, found: [], foundSel: null, poiId: null, snap: 0, section: 'map', follow: true });
  off?.(); off = onFix(step);
  const f = useLoc.getState().fix; if (f) step(f);
  void awake(true);
  if (stopped.historyId) void patch('nav', stopped.historyId, { endedAt: undefined });
}

function step(p: TrackPoint) {
  const { route, to, progress, arrived, rerouting } = useNav.getState();
  if (!route || !to || arrived) return;
  // A rough position is good enough to show the first turn, not to follow the road or to leave it.
  const rough = p.acc !== null && p.acc > 60;
  if (rough && progress) return;
  const pr = routeProgress(route, p, progress?.along ?? 0);
  useNav.setState({ progress: pr });
  if (rough) return;
  pruneAlts(p);
  // A path that ends where it begins would be over at once if being near the end were enough.
  // The same goes for a round trip with stops still to come.
  const stopsLeft = route.steps.some((s) => s.type === 'waypoint' && s.at > pr.along + 30);
  if ((!route.back && !stopsLeft && haversine(p, to) < 40) || (pr.remaining < 25 && pr.offRoute < 40)) {
    say(`You have arrived at ${to.name}`);
    useNav.setState({ arrived: true });
    if (!useNav.getState().demo) void patch('nav', useNav.getState().historyId, { endedAt: Date.now(), arrived: true });
    return;
  }
  // Going back along the route is leaving it too, although the road is the right one.
  furthest = Math.max(furthest, pr.along);
  strayed = pr.offRoute > Math.max(45, (p.acc ?? 0) * 1.5) || (!route.back && pr.along < furthest - 150) ? strayed + 1 : 0;
  if (strayed >= 4 && !rerouting && Date.now() - lastReroute > 10000) void reroute(p, to);
  if (strayed) return;
  const g = spokenGuide(route, pr, p.speed, told, settings().units), text = [intro, g.text].filter(Boolean).join(' ');
  told = g.told; intro = '';
  if (text) say(text);
}

// ---- trying a route out while standing still ----
let playing: ReturnType<typeof setInterval> | undefined, undo: (() => void) | null = null;
/** Drives the route on the screen only, turn after turn, leaving out the long stretches between. Nothing is recorded. */
export function previewDrive(): void {
  const plan = useUi.getState().routes, real = useNav.getState(); if (real.demo) return;
  const route = plan ? plan.routes[plan.sel] : real.route, to = plan?.to ?? real.to, via = plan?.via ?? real.via; if (!route || !to) return;
  const V = 13, driving = !!real.route; let along = plan ? 0 : real.progress?.along ?? 0, rested = 0;
  const here = (): TrackPoint => { const [p, q] = routePiece(route, Math.min(along, route.cum[route.cum.length - 1] - 1), along + 5); return { ...p, t: Date.now(), speed: V, heading: q ? bearing(p, q) : null, acc: 5, alt: null }; };
  const show = () => { const demo = here(); useNav.setState({ demo }); step(demo); };
  undo = () => {
    useNav.setState(driving ? { ...real, demo: null } : { route: null, alts: [], to: null, via: [], progress: null, arrived: false, historyId: '', demo: null });
    ui(plan ? { routes: plan, snap: 1, follow: false } : { follow: true });
    if (driving) { afresh(); off = onFix(step); const f = useLoc.getState().fix; if (f) step(f); } else void awake(false);
  };
  off?.(); off = null; afresh('This is a preview.'); warned = false; void awake(true);
  useNav.setState({ route, to, via, alts: [], progress: null, arrived: false, rerouting: false, historyId: '', demo: here() });
  ui({ routes: null, found: [], foundSel: null, navSel: null, altsOpen: false, snap: 0, section: 'map', follow: true });
  show();
  playing = setInterval(() => {
    const { arrived, progress } = useNav.getState(); rested++;
    if (arrived) { clearInterval(playing); playing = setTimeout(endPreview, 4000); return; }
    along += V;
    if (progress && progress.toNext > 450 && rested > 6) { along = progress.along + progress.toNext - 330; rested = 0; useNav.setState({ progress: { ...progress, along } }); furthest = along; } else if (progress && progress.toNext < 60) rested = 0;
    show();
  }, 1000);
}
export function endPreview(): void { clearInterval(playing); clearTimeout(playing); const f = undo; undo = null; f?.(); }

/** Heads for another place, or calls there on the way, without stopping. The old plan stays until the new road is known. */
export async function changeDrive(place: Dest, onTheWay: boolean): Promise<void> {
  const old = useNav.getState(), p = useLoc.getState().fix;
  if (old.demo) { toast('End the preview first.', 'info'); return; }
  if (!old.route || !old.to || !p || old.rerouting) return;
  useNav.setState({ rerouting: true });
  try {
    const left = viasAhead(old.route, old.via, old.progress?.along ?? 0);
    const to = onTheWay ? old.to : place, via = onTheWay ? [place, ...left] : [], [route] = await getRoutes([p, ...via, to], false);
    if (!useNav.getState().route) return; // stopped meanwhile
    let historyId = old.historyId;
    if (!onTheWay) {
      await patch('nav', old.historyId, { endedAt: Date.now(), arrived: old.arrived });
      const h: NavHistory = { id: crypto.randomUUID(), name: to.as ?? to.name, lat: to.lat, lon: to.lon, poiId: to.poiId, startedAt: Date.now(), distance: route.distance };
      await save('nav', h); historyId = h.id;
    }
    afresh(onTheWay ? `Stopping at ${place.name} first.` : `Now going to ${place.name}.`);
    looked = 0; useNav.setState({ route, alts: [], to, via, progress: null, arrived: false, historyId });
    ui({ navSel: null, follow: true });
    step(useLoc.getState().fix ?? p);
    const back = old.to;
    toast(onTheWay ? `${place.name} added as a stop` : `Now going to ${place.name}`, 'ok', { label: onTheWay ? 'Remove' : `Back to ${back.name.slice(0, 18)}`, run: () => void changeDriveBack(back, left) });
  } finally { useNav.setState({ rerouting: false }); }
}
async function changeDriveBack(to: Dest, via: NavState['via']) {
  const p = useLoc.getState().fix;
  if (!p || !useNav.getState().route) return;
  try { const [route] = await getRoutes([p, ...via, to], false); afresh(); useNav.setState({ route, alts: [], to, via, progress: null, arrived: false }); step(p); } catch (e) { toast((e as Error).message, 'error'); }
}

async function reroute(p: TrackPoint, to: Dest) {
  lastReroute = Date.now(); useNav.setState({ rerouting: true });
  try {
    const { via, route, progress } = useNav.getState();
    if (route?.back) { // back onto the recorded path a little further on, not off to the quickest road
      const total = route.cum[route.cum.length - 1], on = joinAt(route, p, Math.min(total, progress?.along ?? 0)).along, rest = routeFrom(route, Math.min(Math.max(on, total - 1), on + 300)), [lead] = await getRoutes([p, rest.points[0]], false);
      if (useNav.getState().route === route) { afresh('Leading you back to your path.'); useNav.setState({ route: joinRoutes(lead, rest), alts: [], progress: null }); step(useLoc.getState().fix ?? p); }
      return;
    }
    const left = (route ? viasAhead(route, via, progress?.along ?? 0) : via).filter((v) => haversine(v, p) > 300);
    const [r] = await getRoutes([p, ...left, to], false);
    if (useNav.getState().route) { afresh('New route.'); looked = 0; useNav.setState({ route: r, alts: [], via: left, progress: null }); step(useLoc.getState().fix ?? p); }
  } catch { toast('You left the route and a new one could not be loaded. Still showing the old route.', 'error'); } finally { useNav.setState({ rerouting: false }); }
}

/** No question asked, since the driver may be moving; a mistaken tap is undone from the message. */
export function stopNavigation() {
  if (useNav.getState().demo) return endPreview();
  const arrived = useNav.getState().arrived;
  stopDrive(arrived);
  toast(`Navigation stopped.${useRec.getState().trackId ? ' Your journey is still being recorded.' : ''}`, 'info', arrived ? undefined : { label: 'Resume', run: resumeDrive });
}
