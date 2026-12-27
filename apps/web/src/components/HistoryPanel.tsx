import { useEffect, useMemo, useState } from 'react';
import { BarChart3, ChevronLeft, ChevronRight, Download, Play, Trash2, Undo2 } from 'lucide-react';
import { onFoot, bboxOf, dayKey, formatDistance, formatDuration, trackDays, type Stop, type Track } from '@goto/shared';
import { patch, saveMany, useData, useSettings, type Change } from '../store/data.ts';
import { planBack } from '../store/nav.ts';
import { confirm, prompt, report, toast, ui, useUi, type ShownTrack } from '../store/ui.ts';
import { finishJourney, setAutoRecord, useRec } from '../lib/recorder.ts';
import { trackPoints, syncNow } from '../lib/sync.ts';
import { db } from '../lib/db/index.ts';
import { exportTracks, type Format } from '../lib/files.ts';
import { clock, dateLabel } from '../lib/format.ts';
import { mapApi } from '../lib/mapapi.ts';
import { openPoi } from '../lib/pois.ts';
import { addPoi } from './AddPlace.tsx';
import { Empty, Modal, Switch } from './Dialogs.tsx';

/** Eight colors tested to stay apart for color-blind readers; past eight days the rest share grey, never a repeat. */
const DAY = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const dayColor = (i: number) => DAY[i] ?? '#77827c';
const today = () => dayKey(Date.now(), -new Date().getTimezoneOffset());
const stopName = (s: Stop) => s.name ?? s.address?.split(',').slice(0, 2).join(',') ?? `${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}`;
const dur = (t: Track) => (t.endedAt ?? t.startedAt) - t.startedAt;

export function RecorderCard() {
  const { on, trackId, points, moving } = useRec(), { units } = useSettings(), auto = useUi((x) => x.prefs.autoRecord);
  const first = points[0];
  return <div className="mx-3 mb-2 rounded-xl bg-raised px-3 py-1"><Switch on={auto} set={(v) => { if (v) void setAutoRecord(true).catch(report); else void confirm('Stop automatic recording?', trackId ? 'The current journey is finished and saved.' : 'Walks and drives are then recorded only when you start navigation.', 'Stop recording', false).then((ok) => (ok ? setAutoRecord(false).catch(report) : undefined)); }} label="Record automatically" note={trackId ? `Recording${first ? ` since ${clock(first.t)}` : ''}${moving ? '' : ', paused while you stand still'}` : auto && on ? 'On. Starts by itself when you walk or drive.' : auto ? 'Waiting for permission to use your location.' : 'Off. Only drives with navigation are recorded.'} />{trackId && points.length > 1 && <p className="num pb-2 text-sm">{formatDistance(points.reduce((d, p, i) => (i ? d + Math.hypot((p.lat - points[i - 1].lat) * 111195, (p.lon - points[i - 1].lon) * 111195 * Math.cos(p.lat * Math.PI / 180)) : 0), 0), units)} so far</p>}{trackId && points.length > 1 && <button className="btn mb-2 w-full !bg-panel" onClick={() => void planBack(points).catch(report)}><Undo2 size={18} className="shrink-0" /> Go back the same way</button>}{trackId && <button className="btn mb-2 w-full !bg-panel" onClick={() => void finishJourney().then(() => toast('Journey finished and saved')).catch(report)}>Finish this journey now</button>}</div>;
}

export function HistoryPanel() {
  const tracks = useData((s) => s.track), stops = useData((s) => s.stop), { units } = useSettings();
  const done = useMemo(() => Object.values(tracks).filter((t) => t.status !== 'recording').sort((a, b) => a.startedAt - b.startedAt), [tracks]);
  const [month, setMonth] = useState(today().slice(0, 7)), [day, setDay] = useState<string | null>(null), [mode, setMode] = useState<'day' | 'range'>('day');
  const [from, setFrom] = useState(`${today().slice(0, 8)}01`), [to, setTo] = useState(today()), [off, setOff] = useState(new Set<string>()), [ready, setReady] = useState<Record<string, ShownTrack['points']>>({}), [loading, setLoading] = useState(false), [exp, setExp] = useState(false), [fitted, setFitted] = useState('');
  const byDay = useMemo(() => { const m = new Map<string, Track[]>(); for (const t of done) for (const d of trackDays(t)) m.set(d, [...(m.get(d) ?? []), t]); return m; }, [done]);
  const days = mode === 'day' ? (day ? [day] : []) : [...byDay.keys()].filter((d) => d >= from && d <= to).sort();
  const shownDays = days.filter((d) => !off.has(d)), chosen = done.filter((t) => shownDays.some((d) => byDay.get(d)!.includes(t))), key = chosen.map((t) => t.id).join();
  const seen = Object.values(stops).filter((s) => chosen.some((t) => t.id === s.trackId)).sort((a, b) => a.arriveAt - b.arriveAt);
  const colorOf = (t: Track) => (mode === 'day' ? dayColor(byDay.get(day!)?.indexOf(t) ?? 0) : dayColor(days.indexOf(trackDays(t).find((d) => days.includes(d)) ?? '')));

  useEffect(() => { // fetch what is missing, a journey at a time
    let live = true; const need = chosen.filter((t) => !ready[t.id]);
    if (!need.length) return;
    setLoading(true);
    void (async () => { for (const t of need) { try { const p = await trackPoints(t.id); if (!live) return; setReady((r) => ({ ...r, [t.id]: p })); } catch (e) { if (live) report(e); break; } } if (live) setLoading(false); })();
    return () => { live = false; setLoading(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    const list = chosen.filter((t) => ready[t.id]).map((t) => ({ id: t.id, color: colorOf(t), points: ready[t.id] }));
    ui({ tracks: list, stops: seen });
    if (list.length === chosen.length && key && fitted !== key) { const b = bboxOf(list.flatMap((l) => l.points)); if (b) { ui({ follow: false }); mapApi.fit(b); setFitted(key); } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready, stops]);
  useEffect(() => () => ui({ tracks: [], stops: [], replay: null }), []);

  const [y, m] = month.split('-').map(Number), n = new Date(Date.UTC(y, m, 0)).getUTCDate(), lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const shift = (d: number) => setMonth(new Date(Date.UTC(y, m - 1 + d, 1)).toISOString().slice(0, 7)), years = [...new Set([...done.map((t) => +dayKey(t.startedAt, t.tzOffset).slice(0, 4)), +today().slice(0, 4), y])].sort((a, b) => b - a);
  const total = chosen.reduce((s, t) => s + t.distance, 0);
  async function del(t: Track) {
    if (!(await confirm('Delete this journey?', `${dateLabel(dayKey(t.startedAt, t.tzOffset))}, ${formatDistance(t.distance, units)}. The recorded route and its stops are erased from this device and from your server. This cannot be undone.`, 'Delete journey'))) return;
    await saveMany([{ type: 'track', id: t.id, deleted: true }, ...Object.values(stops).filter((s) => s.trackId === t.id).map((s): Change => ({ type: 'stop', id: s.id, deleted: true }))]);
    await db().deletePoints(t.id); void syncNow(); toast('Journey deleted');
  }
  return (
    <div className="pb-6">
      <div className="flex items-center px-4 pt-1"><h2 className="flex-1 text-lg">My travel history</h2><button className="icon-btn -mr-2" aria-label="Travel statistics" onClick={() => ui({ stats: true })}><BarChart3 size={21} /></button></div>
      <RecorderCard />
      <div className="mx-3 mb-2 grid grid-cols-2 gap-1 rounded-lg bg-raised p-1" role="tablist">{([['day', 'By day'], ['range', 'Where have I been?']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={mode === k} onClick={() => { setMode(k); setOff(new Set()); }} className={`min-h-10 rounded-md px-1 pt-0.5 text-sm leading-tight font-semibold ${mode === k ? 'bg-panel shadow-sm' : 'text-muted'}`}>{l}</button>)}</div>
      {mode === 'day' ? <div className="px-3">
        <div className="flex items-center"><button className="icon-btn" aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft /></button><select className="field !min-h-10 !px-1 text-center font-bold" aria-label="Month" value={m} onChange={(e) => setMonth(`${y}-${e.target.value.padStart(2, '0')}`)}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{dateLabel(`2026-${String(i + 1).padStart(2, '0')}-01`, { month: 'short' })}</option>)}</select><select className="field ml-1 !min-h-10 !px-1 text-center font-bold" aria-label="Year" value={y} onChange={(e) => setMonth(`${e.target.value}-${month.slice(5)}`)}>{years.map((v) => <option key={v}>{v}</option>)}</select><button className="icon-btn" aria-label="Next month" onClick={() => shift(1)}><ChevronRight /></button></div>
        <div className="num mt-1 grid grid-cols-7 text-center">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i} className="text-xs font-semibold text-muted">{d}</span>)}{Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}{Array.from({ length: n }, (_, i) => { const k = `${month}-${String(i + 1).padStart(2, '0')}`, has = byDay.get(k); return <button key={k} disabled={!has} aria-pressed={day === k} aria-label={`${dateLabel(k)}${has ? `, ${has.length} ${has.length === 1 ? 'journey' : 'journeys'}` : ', nothing recorded'}`} onClick={() => setDay(k)} className={`m-px flex min-h-10 items-center justify-center rounded-lg pt-0.5 disabled:opacity-100 ${day === k ? 'bg-go font-extrabold text-go-ink' : has ? 'bg-sel font-bold' : 'text-muted'} ${k === today() ? 'outline-2 -outline-offset-2 outline-line' : ''}`}>{i + 1}</button>; })}</div>
      </div> : <div className="px-4"><div className="grid grid-cols-2 gap-2"><label><span className="label">From</span><input className="field !px-2" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label><label><span className="label">To</span><input className="field !px-2" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label></div>
        {days.length > 0 && <div className="mt-3" role="group" aria-label="Days shown on the map"><div className="flex items-center"><span className="label flex-1">Days on the map</span><button className="min-h-9 text-sm font-semibold underline" onClick={() => setOff(off.size ? new Set() : new Set(days))}>{off.size ? 'Show all' : 'Hide all'}</button></div>{days.map((d, i) => <label key={d} className="flex min-h-10 items-center gap-2"><input type="checkbox" className="size-5 accent-go" checked={!off.has(d)} onChange={() => { const s = new Set(off); if (!s.delete(d)) s.add(d); setOff(s); }} /><span className="h-1.5 w-5 shrink-0 rounded-full" style={{ background: dayColor(i) }} /><span className="flex-1 truncate">{dateLabel(d)}</span><span className="num text-sm text-muted">{formatDistance(byDay.get(d)!.reduce((s, t) => s + t.distance, 0), units)}</span></label>)}</div>}</div>}

      {chosen.length > 0 && <div className="mx-4 mt-4 flex items-end gap-2 border-b-2 border-ink pb-1"><div className="min-w-0 flex-1"><h3>{mode === 'day' ? dateLabel(day!) : `${shownDays.length} ${shownDays.length === 1 ? 'day' : 'days'}, ${seen.length} stops`}</h3><p className="num text-sm text-muted">{formatDistance(total, units)}, {formatDuration(chosen.reduce((s, t) => s + dur(t), 0))} travelling</p></div><button className="icon-btn !h-9" aria-label="Export these journeys" onClick={() => setExp(true)}><Download size={19} /></button></div>}
      {loading && <p className="px-4 py-2 text-muted">Loading the recorded route</p>}
      {chosen.map((t) => <JourneyCard key={t.id} t={t} color={colorOf(t)} stops={seen.filter((s) => s.trackId === t.id)} del={() => void del(t).catch(report)} />)}
      {!done.length ? <Empty title="No journeys yet">Turn on “Record automatically”, then walk or drive. Every route, stop and time is kept here for good.</Empty> : !chosen.length && !off.size && <Empty title={mode === 'day' ? 'Choose a day' : 'Nothing recorded in these dates'}>{mode === 'day' ? 'Days with a journey are shaded.' : 'Try a wider range.'}</Empty>}
      {exp && <Modal title="Export journeys" onClose={() => setExp(false)}><p className="mb-3 text-muted">The recorded points exactly as they were captured.</p><div className="grid grid-cols-2 gap-2">{(['gpx', 'kml', 'csv', 'geojson'] as Format[]).map((f) => <button key={f} className="btn" onClick={() => { setExp(false); void exportTracks(chosen, f, mode === 'day' ? `GoTo ${day}` : `GoTo ${from} to ${to}`).catch(report); }}>{f === 'geojson' ? 'GeoJSON' : f.toUpperCase()}</button>)}</div></Modal>}
    </div>
  );
}

/** "1:59 – 2:21 PM": the half of the day is said once when both times share it. */
const between = (a: number, b: number | null, z: number) => { const x = clock(a, z), y = b ? clock(b, z) : ''; return !y ? x : `${x.slice(-3) === y.slice(-3) && / [AP]M$/i.test(x) ? x.slice(0, -3) : x} – ${y}`; };
const shortDate = (t: number, z: number) => dateLabel(dayKey(t, z), { day: 'numeric', month: 'short' });

function JourneyCard({ t, color, stops, del }: { t: Track; color: string; stops: Stop[]; del: () => void }) {
  const { units } = useSettings(), [busy, setBusy] = useState(false), back = `${onFoot(t) ? 'Walk' : 'Drive'} back`;
  return (
    <section className="mx-3 mt-3 border-b border-line pb-3" aria-label={`Journey at ${clock(t.startedAt, t.tzOffset)}`}>
      <button className="flex w-full items-stretch gap-2.5 text-left" title="Name this journey" onClick={() => void prompt('Name this journey', 'Name', t.name ?? '').then((n) => (n ? patch('track', t.id, { name: n }) : undefined))}>
        <span className="w-1.5 shrink-0 rounded-full" style={{ background: color }} />
        <span className="min-w-0 flex-1">{t.name && <span className="block truncate font-bold">{t.name}</span>}<span className="num block leading-snug font-bold whitespace-nowrap">{between(t.startedAt, t.endedAt, t.tzOffset)}</span><span className="num block text-xs text-muted">{shortDate(t.startedAt, t.tzOffset)}, {formatDistance(t.distance, units)}</span></span></button>
      <div className="mt-2 flex gap-1.5"><button className="icon-btn !h-10 !w-10 rounded-lg bg-raised" aria-label="Play this journey" onClick={() => ui({ replay: { trackId: t.id, t: t.startedAt, playing: true, rate: 1 }, snap: 0, follow: false })}><Play size={18} className="fill-current" /></button>
        <button className="btn !min-h-10 min-w-0 flex-1 !px-1 text-sm" aria-label={`${back} the same way`} disabled={busy} onClick={() => { setBusy(true); void trackPoints(t.id).then((p) => planBack(p, t.startPlace ?? undefined)).catch(report).finally(() => setBusy(false)); }}><Undo2 size={17} className="shrink-0" />{back}</button>
        <button className="icon-btn !h-10 !w-10 text-rec" aria-label="Delete this journey" onClick={del}><Trash2 size={17} /></button></div>
      <ol className="mt-1.5">{stops.map((s, i) => <StopRow key={s.id} s={s} n={i + 1} />)}</ol>
    </section>
  );
}
/** Tapping a stop shows it on the map and brings out what can be done with it. */
function StopRow({ s, n }: { s: Stop; n: number }) {
  const poi = useData((d) => (s.poiId ? d.poi[s.poiId] : undefined)), [open, setOpen] = useState(false);
  return (
    <li id={`stop-${s.id}`} className="py-1.5"><button className="flex w-full items-start gap-2.5 text-left" aria-label={`Stop ${n}, ${poi?.name ?? stopName(s)}`} aria-expanded={open} onClick={() => { if (!open) mapApi.fly(s, 15); setOpen(!open); }}><span className="num mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-ink pt-0.5 text-xs font-bold text-panel">{n}</span>
      <span className="min-w-0 flex-1"><span className="line-clamp-2 text-sm leading-snug font-semibold break-words">{poi?.name ?? stopName(s)}</span><span className="num block leading-snug font-bold whitespace-nowrap">{between(s.arriveAt, s.departAt, s.tzOffset)}</span><span className="num block text-xs text-muted">{shortDate(s.arriveAt, s.tzOffset)}, {s.departAt ? formatDuration(s.departAt - s.arriveAt) : 'departure not recorded'}</span></span></button>
      {open && <div className="mt-1.5 flex gap-1.5 pl-8.5"><button className="btn !min-h-10 min-w-0 flex-1 !px-1 text-sm" aria-label="Rename stop" onClick={() => void prompt('Rename stop', 'Name', s.name ?? stopName(s)).then((x) => (x ? patch('stop', s.id, { name: x }) : undefined))}>Rename</button>
        {poi ? <button className="btn !min-h-10 min-w-0 flex-1 !px-1 text-sm" onClick={() => openPoi(poi.id)}>Open</button> : <button className="btn !min-h-10 min-w-0 flex-1 !px-1 text-sm" aria-label="Save stop as a place" onClick={() => void addPoi({ lat: s.lat, lon: s.lon, name: s.name ?? stopName(s), address: s.address, city: s.city, country: s.country, source: 'stop' }).then((p) => patch('stop', s.id, { poiId: p.id })).catch(report)}>Save</button>}</div>}
    </li>
  );
}
