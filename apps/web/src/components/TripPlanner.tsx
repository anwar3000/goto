import { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { dayKey, formatDistance, haversine, optimizeOrder, straightLineMatrix, type LatLon, type Trip, type TripStop } from '@goto/shared';
import { useData, useSettings } from '../store/data.ts';
import { report, toast } from '../store/ui.ts';
import { useLoc, freshFix } from '../lib/location.ts';
import { getMatrix } from '../lib/routing.ts';
import { dateLabel } from '../lib/format.ts';
import { lookOf, matches } from '../lib/pois.ts';
import { Badge } from './Icons.tsx';
import { Modal } from './Dialogs.tsx';

export const HERE = 'My location';
const MOST = 40;
type Order = 'short' | 'near';

/** Tick the places; the order, the road and the drive follow. */
export function TripPlanner({ close, done }: { close: () => void; done: (t: Trip) => Promise<void> }) {
  const poi = useData((s) => s.poi), cats = useData((s) => s.category), fix = useLoc((s) => s.fix), { units } = useSettings();
  const [q, setQ] = useState(''), [folder, setFolder] = useState(''), [on, setOn] = useState<ReadonlySet<string>>(new Set()), [order, setOrder] = useState<Order>('short'), [back, setBack] = useState(false), [busy, setBusy] = useState(false);
  const here = useMemo(() => fix && { lat: Math.round(fix.lat * 1000) / 1000, lon: Math.round(fix.lon * 1000) / 1000 }, [fix && Math.round(fix.lat * 1000), fix && Math.round(fix.lon * 1000)]); // the list must not shuffle while driving past
  const list = useMemo(() => Object.values(poi).filter((p) => matches(p, q) && (!folder || (folder === '*' ? p.favorite : p.categoryIds.includes(folder)))).map((p) => ({ p, d: here ? haversine(here, p) : 0 })).sort((a, b) => a.d - b.d || a.p.name.localeCompare(b.p.name)), [poi, q, folder, here]);
  const chosen = [...on].filter((id) => poi[id]), shown = list.map((x) => x.p.id), all = shown.length > 0 && shown.every((id) => on.has(id));
  const flip = (id: string) => { const s = new Set(on); if (!s.delete(id)) s.add(id); setOn(s); };
  const plan = async () => {
    setBusy(true);
    try {
      if (chosen.length > MOST) throw new Error(`Choose ${MOST} places or fewer for one trip.`);
      const f = await freshFix(), start: TripStop = { id: crypto.randomUUID(), name: HERE, lat: f.lat, lon: f.lon };
      const stops: TripStop[] = [start, ...chosen.map((id) => poi[id]).map((p) => ({ id: crypto.randomUUID(), lat: p.lat, lon: p.lon, name: p.name, poiId: p.id }))], end: TripStop = { ...start, id: crypto.randomUUID(), name: 'Back to the start' }, pts: (LatLon & { name: string })[] = back ? [...stops, end] : stops;
      let cost = straightLineMatrix(pts), road = false;
      try { cost = (await getMatrix(pts)).distance.map((r) => r.map((x) => x ?? 1e9)); road = true; } catch { /* offline: straight lines still give a sensible order */ }
      const o = order === 'short' ? optimizeOrder(cost, back) : [0, ...stops.map((_, i) => i).slice(1).sort((a, b) => cost[0][a] - cost[0][b]), ...(back ? [stops.length] : [])];
      const now = Date.now(), name = folder && folder !== '*' && all && chosen.length === shown.length ? cats[folder].name : 'Trip';
      await done({ id: crypto.randomUUID(), name: `${name}, ${dateLabel(dayKey(now, -new Date().getTimezoneOffset()), { day: 'numeric', month: 'short' })}`, stops: o.map((i) => (i === stops.length ? end : stops[i])), createdAt: now });
      if (!road) toast('Ordered by straight-line distance, because the routing service could not be reached.', 'info');
    } catch (e) { report(e); setBusy(false); }
  };
  return (
    <Modal title="Plan automatically" onClose={close} wide>
      <p className="mb-2 text-sm text-muted">Tick the places you want to see. GoTo starts from where you are and puts them in order.</p>
      <div className="grid grid-cols-2 gap-2"><input className="field" type="search" placeholder="Search places" aria-label="Search your places" value={q} onChange={(e) => setQ(e.target.value)} /><select className="field" aria-label="Folder" value={folder} onChange={(e) => setFolder(e.target.value)}><option value="">All folders</option><option value="*">Favorites</option>{Object.values(cats).sort((a, b) => a.name.localeCompare(b.name)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
      {shown.length > 0 && <button className="min-h-11 text-sm font-semibold underline" onClick={() => { const s = new Set(on); for (const id of shown) if (all) s.delete(id); else s.add(id); setOn(s); }}>{all ? 'Untick all shown' : `Tick all ${shown.length} shown`}</button>}
      <ul className="max-h-[38dvh] divide-y divide-line overflow-y-auto border-y border-line">{list.slice(0, 200).map(({ p, d }) => <li key={p.id}><button role="checkbox" aria-checked={on.has(p.id)} className="flex min-h-13 w-full items-center gap-2.5 py-1.5 text-left" onClick={() => flip(p.id)}><span className={`flex size-6 shrink-0 items-center justify-center rounded-md border-2 ${on.has(p.id) ? 'border-go bg-go text-go-ink' : 'border-muted'}`}>{on.has(p.id) && <Check size={17} strokeWidth={3.5} />}</span><Badge {...lookOf(p, cats)} size={24} /><span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>{here && <span className="num text-sm text-muted">{formatDistance(d, units)}</span>}</button></li>)}{!list.length && <li className="py-3 text-muted">{Object.keys(poi).length ? 'No place matches.' : 'You have no saved places yet.'}</li>}</ul>
      <div role="radiogroup" aria-label="Order" className="mt-3 grid grid-cols-2 gap-1.5">{([['short', 'Shortest drive for all'], ['near', 'Nearest to me first']] as const).map(([k, l]) => <button key={k} role="radio" aria-checked={order === k} onClick={() => setOrder(k)} className={`min-h-12 rounded-lg border-2 px-2.5 text-left text-sm leading-tight font-semibold ${order === k ? 'border-go bg-sel' : 'border-line'}`}>{l}</button>)}</div>
      <label className="flex min-h-12 items-center gap-2.5"><input type="checkbox" className="size-5 accent-go" checked={back} onChange={(e) => setBack(e.target.checked)} />Come back to where I start</label>
      <button className="btn btn-go sticky bottom-0 w-full" disabled={busy || !chosen.length} onClick={() => void plan()}>{busy ? 'Finding the best order' : chosen.length ? `Plan ${chosen.length} ${chosen.length === 1 ? 'place' : 'places'}` : 'Tick a place'}</button>
    </Modal>
  );
}
