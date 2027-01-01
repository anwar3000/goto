import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Navigation, Play, Plus, Search as SearchIcon, X } from 'lucide-react';
import { formatDistance, haversine, nearbyPlaces, placesAlong, stepsAhead, type LatLon, type Nearby, type Poi } from '@goto/shared';
import { useData, useSettings } from '../store/data.ts';
import { report, ui, useUi } from '../store/ui.ts';
import { changeDrive, previewDrive, useNav, viasAhead } from '../store/nav.ts';
import { useLoc } from '../lib/location.ts';
import { isVisible, lookOf, matches } from '../lib/pois.ts';
import { useMapSearch } from '../lib/usesearch.ts';
import { googleNearby, googleOn } from '../lib/google.ts';
import { KINDS, discover } from '../lib/places.ts';
import { Badge, ICONS } from './Icons.tsx';
import { Arrow } from './Arrow.tsx';
import { WebPhotos } from './WebPhotos.tsx';

interface Item extends LatLon { id: string; name: string; icon: string; color: string; poiId?: string; commons?: string; address?: string; googleId?: string; as?: string }
const anywhere = { ahead: Infinity, around: Infinity, max: 30 };
const REACH = 25000, REFRESH = 15000;

/** Saved places, or one kind of public place, along the road ahead. Shared by the drawer and the folded strip. */
function useNearby() {
  const [q, setQ] = useState(''), searching = q.trim().length > 0, hit = useMapSearch(q, searching, () => useLoc.getState().fix);
  const [kind, setKind] = useState('saved'), [state, setState] = useState(''), asked = useRef<{ kind: string; at: LatLon } | null>(null);
  const route = useNav((s) => s.route), to = useNav((s) => s.to), via = useNav((s) => s.via), along = useNav((s) => s.progress?.along ?? 0), fix = useLoc((s) => s.fix);
  const poi = useData((s) => s.poi), cats = useData((s) => s.category), found = useUi((s) => s.found), shared = useUi((s) => s.shared);
  const moved = !!fix && (!asked.current || asked.current.kind !== kind || haversine(asked.current.at, fix) > REFRESH);

  // What was found shows as pins on the map as well.
  useEffect(() => { if (searching) { asked.current = null; ui({ found: hit.results, foundSel: null }); } }, [hit.results, searching]);
  useEffect(() => {
    if (searching) return;
    if (kind === 'saved') { asked.current = null; setState(''); ui({ found: [] }); return; }
    if (!fix || !moved) return;
    const k = KINDS.find((x) => x.id === kind)!, at = { lat: fix.lat, lon: fix.lon }, dy = REACH / 111195, dx = dy / Math.cos(at.lat * Math.PI / 180), changed = asked.current?.kind !== kind;
    asked.current = { kind, at }; if (changed) { ui({ found: [] }); setState(`Looking for ${k.label.toLowerCase()}`); }
    const free = () => discover(k, [at.lon - dx, at.lat - dy, at.lon + dx, at.lat + dy], at);
    // Google's places may be shown on Google's map only.
    const { mapStyle, driveMap } = useUi.getState().prefs;
    (googleOn() && driveMap === 'same' && mapStyle.startsWith('google') ? googleNearby(k, at, REACH).catch(free) : free()).then((f) => { if (asked.current?.at === at && useNav.getState().route) { ui({ found: f }); setState(''); } })
      .catch((e) => { if (asked.current?.kind === kind) setState(changed ? (e as Error).message : ''); });
    // Asked again after every few kilometres, not on every reading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, moved, searching]);

  const items = useMemo<Item[]>(() => {
    const skip = (p: LatLon) => [to, ...via].some((d) => d && haversine(d, p) < 40);
    const mine = (keep: (p: Poi) => boolean) => Object.values(poi).filter((p) => keep(p) && !skip(p)).map((p): Item => ({ id: p.id, lat: p.lat, lon: p.lon, name: p.shortName || p.name, poiId: p.id, ...lookOf(p, cats) }));
    if (searching) return [...mine((p) => matches(p, q)), ...found.filter((f) => !skip(f)).map((f): Item => ({ id: f.id, lat: f.lat, lon: f.lon, name: f.name, address: f.address, icon: f.kind && ICONS[f.kind] ? f.kind : 'pin', color: '#1D5FA8' }))];
    const extra: Item[] = shared && !skip(shared) ? [{ id: shared.id, lat: shared.lat, lon: shared.lon, name: shared.name, icon: 'pin', color: '#1D5FA8' }] : [];
    if (kind === 'saved') return [...extra, ...mine((p) => isVisible(p, cats))];
    return [...extra, ...found.filter((f) => !skip(f)).map((f) => ({ id: f.id, lat: f.lat, lon: f.lon, name: f.name, commons: f.commons, googleId: f.googleId, as: f.googleId ? f.label : undefined, address: f.googleId ? f.address : undefined, icon: ICONS[kind] ? kind : 'pin', color: '#1D5FA8' }))];
  }, [kind, poi, cats, found, shared, to, via, q, searching]);
  // A shared place shows however far away it is.
  const far = shared && !searching ? items.filter((i) => i.id === shared.id) : [];
  const on = useMemo(() => (route ? placesAlong(route, items) : {}), [route, items]);
  const note = !searching ? state : hit.state === 'busy' ? 'Searching' : hit.state === 'error' ? hit.error : hit.state === 'none' && !items.length ? 'Nothing found. Check the spelling, or paste a map link.' : '';
  // A search may be for anywhere, so distance does not hide a result.
  return { kind, setKind, q, setQ, searching, state: note, list: fix ? [...nearbyPlaces(far, on, along, fix, anywhere), ...nearbyPlaces(items.filter((i) => !far.includes(i)), on, along, fix, searching ? anywhere : undefined)] : [] };
}

const SearchField = ({ q, set, focus }: { q: string; set: (q: string) => void; focus?: boolean }) => (
  <div className="relative mt-1"><SearchIcon size={17} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted" aria-hidden /><input data-search="drive" className="field !pr-10 !pl-9" autoFocus={focus} placeholder="Search" aria-label="Search for a place to go" autoComplete="off" enterKeyHint="search" value={q} onChange={(e) => { set(e.target.value); ui({ navSel: null }); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />{q && <button className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted" aria-label="Clear search" onClick={() => set('')}><X size={18} /></button>}</div>
);
const KindSelect = ({ kind, set, className }: { kind: string; set: (k: string) => void; className: string }) => (
  <select className={className} aria-label="Places to show" value={kind} onChange={(e) => { set(e.target.value); ui({ navSel: null }); }}><option value="saved">My places</option>{KINDS.filter((k) => k.id !== 'airport').map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
);

function Choice({ n }: { n: Nearby<Item> }) {
  const busy = useNav((s) => s.rerouting), go = (stop: boolean) => void changeDrive({ lat: n.place.lat, lon: n.place.lon, name: n.place.name, poiId: n.place.poiId, as: n.place.as }, stop).catch(report);
  return <div className="@container"><div className="grid gap-2 @[180px]:grid-cols-2"><button className="btn btn-go !min-h-12 !px-1 text-sm" disabled={busy} onClick={() => go(false)}><Navigation size={16} className="shrink-0 fill-current" />Go here</button><button className="btn !min-h-12 !px-1 text-sm" disabled={busy} onClick={() => go(true)}><Plus size={16} className="shrink-0" />Add stop</button></div></div>;
}
const where = (n: Nearby<Item>) => (!n.ahead ? 'around you' : n.off > 250 ? 'ahead, off route' : 'ahead');

/** The stops of a trip, in the order they are driven. */
function StopsAhead({ strip }: { strip?: boolean }) {
  const route = useNav((s) => s.route), via = useNav((s) => s.via), to = useNav((s) => s.to), along = useNav((s) => s.progress?.along ?? 0), left = useNav((s) => s.progress?.remaining), { units } = useSettings();
  const ahead = useMemo(() => (route && via.length ? viasAhead(route, via, -100) : []), [route, via]).filter((v) => v.at > along + 30);
  if (!route || !to || !ahead.length) return null;
  const all = [...ahead.map((v) => ({ n: v.n, name: v.name, d: v.at - along })), { n: via.length + 1, name: to.name, d: left ?? route.cum[route.cum.length - 1] }];
  if (strip) return <p className="flex min-h-11 items-center gap-2 rounded-xl bg-panel px-3 shadow-md"><span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-ink pt-0.5 text-xs font-bold text-panel">{all[0].n}</span><span className="min-w-0 flex-1 truncate font-bold">{all[0].name}</span><b className="num">{formatDistance(all[0].d, units)}</b><span className="num text-sm text-muted">{all.length - 1} more</span></p>;
  return <section aria-label="Stops" className="border-b border-line px-3 pt-2 pb-2"><h3 className="mb-1 text-sm">Your stops</h3><ol>{all.map((s, i) => <li key={s.n} className={`flex min-h-10 items-center gap-2 ${i ? 'text-muted' : 'text-lg font-bold'}`}><span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-ink pt-0.5 text-xs font-bold text-panel">{s.n}</span><span className="min-w-0 flex-1 truncate">{s.name}</span><span className="num shrink-0">{formatDistance(s.d, units)}</span></li>)}</ol></section>;
}

/** The next turns with their distances, and the whole list when asked. */
function TurnsAhead() {
  const route = useNav((s) => s.route), along = useNav((s) => s.progress?.along ?? 0), arrived = useNav((s) => s.arrived), demo = useNav((s) => !!s.demo), { units } = useSettings(), [all, setAll] = useState(false);
  if (!route || arrived) return null;
  const list = stepsAhead(route, along);
  return (
    <section aria-label="Next turns" className="border-b border-line px-3 pt-2 pb-2">
      <div className="flex items-center"><h3 className="flex-1 text-sm">Next turns</h3>{!demo && <button className="-my-1 flex min-h-11 items-center gap-1.5 px-1 text-sm font-bold text-go" onClick={previewDrive}><Play size={15} className="fill-current" />Preview</button>}</div>
      <ol>{list.slice(0, all ? 200 : 3).map((s, i) => <li key={s.at} className={`flex min-h-11 items-center gap-2.5 py-1 ${i ? '' : 'text-base font-bold'}`}><Arrow s={s} size={22} /><span className="line-clamp-2 min-w-0 flex-1 leading-tight">{s.text}</span><span className="num shrink-0">{formatDistance(s.at - along, units)}</span></li>)}</ol>
      {list.length > 3 && <button className="min-h-10 text-sm font-semibold text-muted underline" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length} turns`}</button>}
    </section>
  );
}

export function NearbyPanel() {
  const { kind, setKind, q, setQ, searching, state, list } = useNearby(), sel = useUi((s) => s.navSel), { units } = useSettings(), to = useNav((s) => s.to);
  useEffect(() => { if (sel) document.getElementById(`near-${sel}`)?.scrollIntoView({ block: 'nearest' }); }, [sel]);
  const Row = (n: Nearby<Item>) => {
    const open = sel === n.place.id, close = n.ahead && n.distance < 1000;
    return (
      <li key={n.place.id} id={`near-${n.place.id}`} className={`border-b border-line px-3 ${open || close ? 'bg-sel' : ''}`}>
        <button className="flex min-h-15 w-full items-center gap-2.5 py-2 text-left" aria-expanded={open} onClick={() => ui({ navSel: open ? null : n.place.id })}>
          <Badge icon={n.place.icon} color={n.place.color} size={26} />
          <span className="min-w-0 flex-1"><span className="line-clamp-2 leading-tight font-semibold">{n.place.name}</span>{n.ahead && n.off > 250 && <span className="block text-xs text-muted">{formatDistance(n.off, units)} off your route</span>}{searching && n.place.address && <span className="line-clamp-2 text-xs break-words text-muted">{n.place.address}</span>}</span>
          <span className="num shrink-0 text-right text-lg leading-none font-extrabold">{formatDistance(n.distance, units)}</span>
        </button>
        {open && <div className="space-y-2 pb-3"><Choice n={n} /><WebPhotos of={n.place} ask /></div>}
      </li>
    );
  };
  const ahead = list.filter((n) => n.ahead), around = list.filter((n) => !n.ahead);
  return (
    <><TurnsAhead /><StopsAhead /><section aria-label="Nearby places" className="pb-4">
      <div className="sticky top-0 z-10 border-b border-line bg-panel px-3 pt-1 pb-2"><p className="truncate text-xs text-muted">Going to {to?.name}</p><SearchField q={q} set={setQ} />{!searching && <KindSelect kind={kind} set={setKind} className="field mt-1.5 !px-2 font-bold" />}</div>
      {state && <p className="px-3 py-3 text-sm text-muted">{state}</p>}
      {ahead.length > 0 && <><h3 className="flex items-center gap-1.5 px-3 pt-3 pb-1 text-sm"><ArrowUp size={15} strokeWidth={3} />Coming up</h3><ul>{ahead.map(Row)}</ul></>}
      {around.length > 0 && <><h3 className="px-3 pt-3 pb-1 text-sm">{searching ? 'Elsewhere' : 'Around you'}</h3><ul>{around.map(Row)}</ul></>}
      {!list.length && !state && !searching && <p className="px-3 py-4 text-sm text-muted">{kind === 'saved' ? 'None of your places are near this route. Choose another kind above, such as petrol or EV chargers.' : 'Nothing of this kind nearby.'}</p>}
    </section></>
  );
}

/** The same list on the folded screen: a row of chips above the buttons, so the map stays in view. */
export function NearbyStrip() {
  const { kind, setKind, q, setQ, state, list } = useNearby(), typing = useUi((s) => s.navSearch), sel = useUi((s) => s.navSel), { units } = useSettings(), cur = list.find((n) => n.place.id === sel);
  return (
    <section aria-label="Nearby places" className="mb-3 space-y-2"><StopsAhead strip />
      {cur && <div className="rounded-2xl bg-panel p-3 shadow-[0_2px_12px_rgb(0_0_0/.35)]"><div className="mb-2 flex items-center gap-2.5"><Badge icon={cur.place.icon} color={cur.place.color} /><span className="min-w-0 flex-1"><span className="line-clamp-2 leading-tight font-bold">{cur.place.name}</span><span className="num text-sm text-muted">{formatDistance(cur.distance, units)} {where(cur)}</span></span><button className="icon-btn" aria-label="Close" onClick={() => ui({ navSel: null })}><X size={20} /></button></div><div className="space-y-2"><Choice n={cur} /><WebPhotos key={cur.place.id} of={cur.place} ask /></div></div>}
      {typing && <div className="flex items-end rounded-xl bg-panel px-2 pt-1 pb-2 shadow-md"><div className="flex-1"><SearchField q={q} set={setQ} focus /></div><button className="icon-btn" aria-label="Close search" onClick={() => { setQ(''); ui({ navSearch: false }); }}><X size={20} /></button></div>}
      <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none]"><KindSelect kind={kind} set={setKind} className="chip !min-h-12 !rounded-xl shadow-md" />
        {list.slice(0, 10).map((n) => <button key={n.place.id} className="chip !min-h-12 !rounded-xl !px-2 shadow-md" aria-pressed={sel === n.place.id} onClick={() => ui({ navSel: n.place.id })}><Badge icon={n.place.icon} color={n.place.color} size={24} /><span className="max-w-28 truncate">{n.place.name}</span><b className="num">{formatDistance(n.distance, units)}</b></button>)}
        {(state || !list.length) && <span className="chip !min-h-12 !rounded-xl font-normal text-muted shadow-md">{state || 'Nothing near this route'}</span>}</div>
    </section>
  );
}
