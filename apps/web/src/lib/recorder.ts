import { create } from 'zustand';
import { emptyTrackStats, linkStops, processTrack, MoveFilter, Segmenter, type Stop, type Track, type TrackPoint } from '@goto/shared';
import { db } from './db/index.ts';
import { isNative, native } from './native.ts';
import { onFix, startLocation, useLoc } from './location.ts';
import { loadAll, save, saveMany, settings, useData } from '../store/data.ts';
import { setPrefs, toast, useUi } from '../store/ui.ts';
import { queueLookups } from './places.ts';

/** Recording is on or off; while on, journeys begin and end by themselves. */
export const useRec = create<{ on: boolean; trackId: string | null; points: TrackPoint[]; /** false while standing still, when nothing is stored */ moving: boolean }>(() => ({ on: false, trackId: null, points: [], moving: false }));
let mover = new MoveFilter(), still: ReturnType<typeof setTimeout> | undefined;
/** Is this reading worth keeping? Also keeps the dot on the map honest. */
function moves(p: TrackPoint): boolean {
  if (!mover.accept(p)) return false;
  clearTimeout(still); still = setTimeout(() => useRec.setState({ moving: false }), 20000);
  if (!useRec.getState().moving) useRec.setState({ moving: true });
  return true;
}

let seg: Segmenter | null = null, before: TrackPoint | null = null, off: (() => void) | null = null;
let chain: Promise<unknown> = Promise.resolve();
const serial = <T,>(f: () => Promise<T>): Promise<T> => { const p = chain.then(f, f); chain = p.catch(() => {}); return p; };

const newTrack = (p: { t: number }): Track => ({ id: crypto.randomUUID(), startedAt: p.t, endedAt: null, tzOffset: -new Date(p.t).getTimezoneOffset(), status: 'recording', source: 'web', ...emptyTrackStats });

async function begin(first: TrackPoint[]) {
  mover = new MoveFilter(); first.forEach(moves);
  const t = newTrack(first[0]);
  await save('track', { ...t, start: { lat: first[0].lat, lon: first[0].lon } });
  await db().addPoints(t.id, first, false);
  await db().setKv('recording', t.id);
  useRec.setState({ trackId: t.id, points: first });
  await closeOpenStops();
}
async function finish() {
  const id = useRec.getState().trackId;
  useRec.setState({ trackId: null, points: [] });
  await db().setKv('recording', undefined);
  if (id) await finalize(id);
}

export async function feedWeb(p: TrackPoint): Promise<void> {
  if (!seg) return;
  const ev = seg.feed(p), prev = before;
  before = p;
  if (ev === 'start') return begin(prev && p.t - prev.t < 120000 ? [prev, p] : [p]);
  if (ev === 'record') {
    const { trackId, points } = useRec.getState();
    if (!trackId) return begin([p]);
    if (!moves(p)) return;
    await db().addPoints(trackId, [p], false);
    useRec.setState({ points: [...points, p] });
  }
  if (ev === 'end') { await finish(); if (!auto()) void stopRecording(); }
}

const auto = () => useUi.getState().prefs.autoRecord;
/** immediately: start a journey now instead of waiting for movement. */
export async function startRecording(immediately = false): Promise<void> {
  await startLocation();
  const { splitMinutes } = settings();
  if (isNative) {
    const s = await native.startTracking({ auto: auto(), immediately, splitMinutes, intervalMs: 1000 });
    useRec.setState({ on: s.on, trackId: s.trackId });
    return;
  }
  if (useRec.getState().on) { seg?.setSplit(splitMinutes * 60000); if (immediately && !useRec.getState().trackId) seg = new Segmenter(splitMinutes * 60000, true); return; }
  seg = new Segmenter(splitMinutes * 60000, immediately); before = null;
  off = onFix((p) => void serial(() => feedWeb(p)));
  useRec.setState({ on: true });
  await db().setKv('recorderOn', true);
}
export async function stopRecording(): Promise<void> {
  if (isNative) { await native.stopTracking(); useRec.setState({ on: false, trackId: null, points: [] }); await refreshNative(); return; }
  off?.(); off = null; seg = null;
  useRec.setState({ on: false });
  await db().setKv('recorderOn', undefined);
  await serial(finish);
}

/** The user's choice in Settings and History. */
export async function setAutoRecord(on: boolean): Promise<void> { setPrefs({ autoRecord: on, autoTold: true }); await (on ? startRecording() : stopRecording()); }
/** Ends the journey now instead of after standing still, and stays ready for the next one. */
export async function finishJourney(): Promise<void> { await stopRecording(); if (auto()) await startRecording(); }
/** Called once GPS is allowed, each time the app opens. */
export async function autoRecord(): Promise<void> {
  if (!auto() || useRec.getState().on || ['off', 'denied', 'unavailable'].includes(useLoc.getState().status)) return;
  await startRecording();
  if (isNative && !useUi.getState().prefs.autoTold) { setPrefs({ autoTold: true }); toast('GoTo now records your journeys by itself when you move. You can turn this off in Settings.', 'info'); }
}

/** Works out distance, stops and visits for a closed recording. The raw points are never changed. */
export async function finalize(id: string): Promise<void> {
  const d = useData.getState(), t = d.track[id];
  if (!t) return;
  const points = await db().points(id);
  const old = Object.values(d.stop).filter((s) => s.trackId === id);
  const r = processTrack({ ...t, endedAt: t.endedAt ?? points.at(-1)?.t ?? t.startedAt }, points, settings().stopMinutes * 60000, old);
  await saveMany([{ type: 'track', data: r.track }, ...r.stops.map((s): { type: 'stop'; data: Stop } => ({ type: 'stop', data: s }))]);
  await closeOpenStops();
  queueLookups();
}

async function closeOpenStops() {
  const d = useData.getState(), changed = linkStops(Object.values(d.stop), Object.values(d.track));
  if (changed.length) await saveMany(changed.map((s) => ({ type: 'stop', data: s })));
}

/** Picks up journeys the Android service recorded while the app was closed, and any cut short by a dead battery. */
async function refreshNative() {
  await loadAll();
  const s = await native.trackingStatus();
  useRec.setState({ on: s.on, trackId: s.trackId, points: s.trackId ? await db().points(s.trackId) : [] });
  await finalizeLoose(s.trackId);
}
async function finalizeLoose(except: string | null) {
  for (const t of Object.values(useData.getState().track)) {
    // Only recordings made here: another device finishes its own, and this one may not have its points yet.
    if (t.status !== 'done' && t.id !== except && t.source === (isNative ? 'android' : 'web') && await db().pointCount(t.id) > 0) await finalize(t.id);
  }
}

export async function initRecorder(): Promise<void> {
  if (isNative) {
    await refreshNative();
    await native.addListener('track', () => void refreshNative());
    onFix((p) => { const r = useRec.getState(); if (r.trackId && moves(p)) useRec.setState({ points: [...r.points, p] }); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void refreshNative(); });
    return;
  }
  await db().setKv('recording', undefined);
  await finalizeLoose(null);
  if (await db().getKv('recorderOn')) await startRecording();
}
