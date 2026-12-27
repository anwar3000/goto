import { useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, LocateFixed, MapPin, Navigation, Plus, Route as RouteIcon, Shuffle, Trash2 } from 'lucide-react';
import { bboxOf, encodePolyline, formatDistance, formatDuration, decodePolyline, googleNavLink, optimizeOrder, cumulative, straightLineMatrix, viaMarks, type Trip, type TripStop } from '@goto/shared';
import { remove, save, useData, useSettings } from '../store/data.ts';
import { confirm, pickOnMap, prompt, report, toast, ui, useUi } from '../store/ui.ts';
import { planDrive } from '../store/nav.ts';
import { freshFix } from '../lib/location.ts';
import { getMatrix, getRoutes } from '../lib/routing.ts';
import { exportTrip } from '../lib/files.ts';
import { lookOf, matches } from '../lib/pois.ts';
import { mapApi } from '../lib/mapapi.ts';
import { Badge } from './Icons.tsx';
import { HERE, TripPlanner } from './TripPlanner.tsx';
import { Empty, Modal } from './Dialogs.tsx';
import { share } from './PoiDetail.tsx';

export function TripsPanel() {
  const trips = useData((s) => s.trip), id = useUi((s) => s.tripId), { units } = useSettings(), [auto, setAuto] = useState(false);
  if (id && trips[id]) return <TripEditor t={trips[id]} />;
  const list = Object.values(trips).sort((a, b) => b.createdAt - a.createdAt);
  const create = async () => { const name = await prompt('New trip', 'Name', '', 'Create trip'); if (!name) return; const t: Trip = { id: crypto.randomUUID(), name, stops: [], createdAt: Date.now() }; await save('trip', t); ui({ tripId: t.id, snap: 2 }); };
  return <div className="pb-4"><div className="flex items-center px-4 pt-1"><h2 className="flex-1 text-lg">Trips</h2><button className="btn btn-go !min-h-10" onClick={() => void create()}><Plus size={18} /> New trip</button></div>
    <div className="px-4 pt-2"><button className="plate flex min-h-13 w-full items-center justify-center gap-2.5 text-base font-extrabold" onClick={() => setAuto(true)}><Shuffle size={20} />Plan automatically</button></div>{auto && <TripPlanner close={() => setAuto(false)} done={async (t) => { await save('trip', t); ui({ tripId: t.id, snap: 1 }); showTrip(t); setAuto(false); await calcTrip(t).catch(() => toast('The road could not be worked out now. The order is saved.', 'info')); }} />}
    {list.length ? <ul className="mt-2">{list.map((t) => <li key={t.id}><button className="row border-b border-line" onClick={() => { ui({ tripId: t.id, snap: 1 }); showTrip(t); }}><RouteIcon size={22} className="shrink-0 text-go" /><span className="min-w-0 flex-1 py-1.5"><span className="block truncate font-semibold">{t.name}</span><span className="num block text-sm text-muted">{t.stops.length} {t.stops.length === 1 ? 'stop' : 'stops'}{t.route && `, ${formatDistance(t.route.distance, units)}, ${formatDuration(t.route.duration * 1000)}`}</span></span></button></li>)}</ul> : <Empty title="No trips yet">Create one, add the places you want to see, and GoTo works out the road between them.</Empty>}</div>;
}

function showTrip(t: Trip) {
  if (t.stops.length < 2) { ui({ routes: null }); if (t.stops[0]) mapApi.fly(t.stops[0], 12); return; }
  const points = t.route ? decodePolyline(t.route.polyline) : t.stops, last = t.stops.at(-1)!;
  // Drawn as finished tracks rather than a drivable route, so nothing suggests navigation has begun.
  ui({ routes: null, follow: false, tracks: t.route ? [{ id: t.id, color: '#8B2CF5', points: points.map((p, i) => ({ ...p, t: i, speed: null, heading: null, acc: null, alt: null })) }] : [], stops: t.stops.map((s) => ({ id: s.id, trackId: t.id, lat: s.lat, lon: s.lon, arriveAt: 0, departAt: null, tzOffset: 0 })) });
  const b = bboxOf([...points, last]); if (b) mapApi.fit(b);
}

/** Works out the road through all stops in their order, and how far each is from the one before. */
async function calcTrip(base: Trip): Promise<Trip> {
  const [r] = await getRoutes(base.stops, false), at = [0, ...viaMarks(r, base.stops.slice(1, -1)), r.cum[r.cum.length - 1]], scale = r.distance / (r.cum[r.cum.length - 1] || 1);
  const n: Trip = { ...base, route: { distance: r.distance, duration: r.duration, polyline: encodePolyline(r.points), provider: r.provider, legs: at.slice(1).map((x, i) => Math.round((x - at[i]) * scale)) } };
  await save('trip', n); if (useUi.getState().tripId === n.id) showTrip(n); return n;
}
function TripEditor({ t }: { t: Trip }) {
  const { units } = useSettings(), cats = useData((s) => s.category), [adding, setAdding] = useState(false), [busy, setBusy] = useState(''), [menu, setMenu] = useState(false), [open, setOpen] = useState('');
  const set = async (stops: TripStop[]) => { const n = { ...t, stops, route: undefined }; await save('trip', n); showTrip(n); };
  const work = async (label: string, f: () => Promise<void>) => { setBusy(label); try { await f(); } catch (e) { report(e); } finally { setBusy(''); } };
  const move = (i: number, d: number) => { const s = [...t.stops]; [s[i], s[i + d]] = [s[i + d], s[i]]; void set(s); };
  const calc = (base = t) => calcTrip(base);
  const optimize = () => work('Finding the best order', async () => {
    let cost: number[][], by = 'driving time';
    try { cost = (await getMatrix(t.stops)).duration.map((r) => r.map((x) => x ?? 1e9)); } catch { cost = straightLineMatrix(t.stops); by = 'straight-line distance, because the routing service could not be reached'; }
    const o = optimizeOrder(cost), before = t.stops;
    if (o.every((x, i) => x === i)) { toast('Your order is already the best one.'); if (!t.route) await calc(); return; }
    const n = { ...t, stops: o.map((i) => t.stops[i]), route: undefined }; await save('trip', n); showTrip(n);
    toast(`Reordered by ${by}. The first stop stays first.`, 'ok', { label: 'Undo', run: () => void set(before) });
    await calc(n);
  });
  const drive = () => work('Finding the way', async () => {
    const last = t.stops.at(-1)!, first = t.stops[0], me = await freshFix(), near = t.stops.length > 1 && (first.name === HERE || mapDistance(me, first) < 200);
    await planDrive({ lat: last.lat, lon: last.lon, name: last.name, poiId: last.poiId }, (t.stops.length > 1 ? t.stops.slice(near ? 1 : 0, -1) : []).map((s) => ({ lat: s.lat, lon: s.lon, name: s.name })));
    ui({ tracks: [], stops: [] });
  });
  const close = () => ui({ tripId: null, tracks: [], stops: [], routes: null });
  return (
    <div className="px-4 pb-6">
      <div className="flex items-center"><button className="icon-btn -ml-3" aria-label="Back to trips" onClick={close}><ArrowLeft /></button><button className="min-w-0 flex-1 truncate pt-0.5 text-left text-lg font-bold" onClick={() => void prompt('Rename trip', 'Name', t.name).then((n) => (n ? save('trip', { ...t, name: n }) : undefined))} aria-label={`Rename ${t.name}`}>{t.name}</button></div>
      {t.route && <p className="num mb-2 font-semibold">{formatDistance(t.route.distance, units)}, about {formatDuration(t.route.duration * 1000)} of driving</p>}
      <ol className="divide-y divide-line border-y border-line">{t.stops.map((s, i) => { const from = t.stops[0].name === HERE ? 0 : 1, leg = i > 0 ? t.route?.legs?.[i - 1] : undefined; return <li key={s.id}>
        <button className="flex min-h-12 w-full items-center gap-2.5 py-1 text-left" aria-expanded={open === s.id} onClick={() => { if (open !== s.id) mapApi.fly(s, 14); setOpen(open === s.id ? '' : s.id); }}><span className="num flex size-7 shrink-0 items-center justify-center rounded-full bg-ink pt-0.5 text-sm font-bold text-panel">{i + from || <LocateFixed size={16} aria-label="Start" />}</span><span className="line-clamp-2 min-w-0 flex-1 leading-tight font-semibold break-words">{s.name}</span>{leg !== undefined && <span className="num shrink-0 text-sm text-muted">{formatDistance(leg, units)}</span>}</button>
        {open === s.id && <div className="grid grid-cols-3 gap-1.5 pb-2"><button className="btn !min-h-11" aria-label={`Move ${s.name} up`} disabled={!i} onClick={() => move(i, -1)}><ArrowUp size={18} /></button><button className="btn !min-h-11" aria-label={`Move ${s.name} down`} disabled={i === t.stops.length - 1} onClick={() => move(i, 1)}><ArrowDown size={18} /></button>
          <button className="btn !min-h-11 text-rec" aria-label={`Remove ${s.name}`} onClick={() => void confirm(`Remove ${s.name} from this trip?`, 'The saved place itself is kept.', 'Remove stop').then((ok) => (ok ? set(t.stops.filter((x) => x.id !== s.id)) : undefined))}><Trash2 size={17} /></button></div>}</li>; })}</ol>
      {!t.stops.length && <p className="py-3 text-muted">Add where you start, then the places along the way.</p>}
      <button className="btn mt-3 w-full" onClick={() => setAdding(true)}><Plus size={18} /> Add stop</button>
      {t.stops.length > 1 && <div className="mt-2 grid grid-cols-2 gap-2"><button className="btn" disabled={!!busy} onClick={() => void work('Calculating', async () => { await calc(); })}><RouteIcon size={18} /> Calculate route</button><button className="btn" disabled={!!busy || t.stops.length < 3} onClick={() => void optimize()}><Shuffle size={18} /> Best order</button></div>}
      {t.stops.length > 0 && <button className="plate mt-2 flex min-h-14 w-full items-center justify-center gap-3 text-lg font-extrabold" disabled={!!busy} onClick={() => void drive()}><Navigation className="fill-white" />{busy || 'Drive this trip'}</button>}
      <div className="mt-2 grid grid-cols-2 gap-2"><button className="btn" disabled={!t.stops.length} onClick={() => setMenu(true)}>Share or export</button><button className="btn text-rec" onClick={() => void confirm(`Delete trip “${t.name}”?`, 'The places in it are kept. Recorded journeys are not affected.', 'Delete trip').then((ok) => { if (ok) { close(); void remove('trip', [t.id]); } })}>Delete trip</button></div>
      {adding && <AddStop close={() => setAdding(false)} add={(s) => { setAdding(false); void set([...t.stops, { ...s, id: crypto.randomUUID() }]); }} looks={(p) => lookOf(p, cats)} />}
      {menu && <Modal title="Share or export" onClose={() => setMenu(false)}><div className="grid gap-2"><button className="btn" onClick={() => { setMenu(false); const l = t.stops.at(-1)!, w = t.stops.slice(1, -1).slice(0, 9).map((s) => `${s.lat},${s.lon}`).join('%7C'); void share(t.name, `${t.name}\n${t.stops.map((s, i) => `${i + 1}. ${s.name}`).join('\n')}\n${googleNavLink(l).replace('&dir_action=navigate', '')}&origin=${t.stops[0].lat},${t.stops[0].lon}${w ? `&waypoints=${w}` : ''}`); }}>Share as text with a Google Maps link</button><button className="btn" onClick={() => { setMenu(false); void exportTrip(t, 'gpx').catch(report); }}>GPX file</button><button className="btn" onClick={() => { setMenu(false); void exportTrip(t, 'kml').catch(report); }}>KML file</button></div></Modal>}
    </div>
  );
}
const mapDistance = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => cumulative([a, b])[1];

function AddStop({ add, close, looks }: { add: (s: Omit<TripStop, 'id'>) => void; close: () => void; looks: (p: Parameters<typeof lookOf>[0]) => ReturnType<typeof lookOf> }) {
  const poi = useData((s) => s.poi), [q, setQ] = useState(''), list = useMemo(() => Object.values(poi).filter((p) => matches(p, q)).sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name)).slice(0, 60), [poi, q]), [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return <Modal title="Add stop" onClose={close}>
    <button className="row !px-1 font-semibold" onClick={() => void freshFix().then((f) => add({ lat: f.lat, lon: f.lon, name: HERE })).catch(report)}><LocateFixed size={21} /> Where I am now</button>
    <button className="row !px-1 font-semibold" onClick={() => { setHidden(true); void pickOnMap('Tap the stop on the map').then(async (p) => { if (!p) return close(); const name = await prompt('Name this stop', 'Name', 'Stop', 'Add stop'); if (name) add({ ...p, name }); else close(); }); }}><MapPin size={21} /> Pick on the map</button>
    <input className="field my-2" type="search" placeholder="Find a saved place" aria-label="Find a saved place" value={q} onChange={(e) => setQ(e.target.value)} />
    {list.map((p) => <button key={p.id} className="row !px-1" onClick={() => add({ lat: p.lat, lon: p.lon, name: p.name, poiId: p.id })}><Badge {...looks(p)} /><span className="truncate">{p.name}</span></button>)}{!list.length && <p className="py-3 text-muted">No saved place matches.</p>}
  </Modal>;
}
