import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, MapPin, Search as SearchIcon, X } from 'lucide-react';
import { bboxOf, formatCoords, formatDistance, haversine, parseLocation } from '@goto/shared';
import { newPoi, save, saveMany, settings, useData, useSettings, type Change } from '../store/data.ts';
import { pickOnMap, prompt, report, toast, ui, useUi, type Found } from '../store/ui.ts';
import { useNav } from '../store/nav.ts';
import { useLoc } from '../lib/location.ts';
import { mapApi } from '../lib/mapapi.ts';
import { KINDS, areaText, discover, discoverArea, geocode, geocodeArea, geocodeLoose, reverse, understand } from '../lib/places.ts';
import { lookOf, matches, openPoi } from '../lib/pois.ts';
import { addPoi } from './AddPlace.tsx';
import { Badge, ICONS } from './Icons.tsx';
import { Empty } from './Dialogs.tsx';
import { GoogleInfo } from './GoogleInfo.tsx';
import { googleArea, googleOn } from '../lib/google.ts';
import { WebPhotos } from './WebPhotos.tsx';
import { FolderPicker } from './PlacesPanel.tsx';

const asFound = (p: { lat: number; lon: number; name?: string }, address?: string): Found => ({ id: `held:${p.lat},${p.lon}`, lat: p.lat, lon: p.lon, name: p.name ?? 'Selected spot', address });

/** Text shared from Google Maps, WhatsApp, a browser or anywhere else: shows the place, ready to go to or save. */
export async function takeLocation(text: string): Promise<void> {
  const show = (list: Found[], title: string) => {
    if (useNav.getState().route) { ui({ shared: list[0], navSel: list[0].id, section: 'map', stats: false }); return; } // driving: offered in the nearby list
    if (list.length === 1) openFound(list, title, list[0]); else showFound(list, title);
  };
  toast('Opening the shared place', 'info');
  const r = await understand(text);
  if (r.kind === 'coords') {
    const f = asFound(r, r.approximate ? 'Position is approximate' : formatCoords(r)); show([f], f.name);
    if (r.approximate) toast('The link had no exact pin, so check the position on the map.', 'info');
    const a = await reverse(r).catch(() => null), named = (x: Found): Found => ({ ...x, address: a!.address, city: a!.city, region: a!.region, country: a!.country, name: x.name === 'Selected spot' ? a!.address!.split(',').slice(0, 2).join(',') : x.name });
    if (a?.address) { const s = useUi.getState(); if (s.found[0]?.id === f.id) ui({ found: [named(f)] }); if (s.shared?.id === f.id) ui({ shared: named(f) }); }
    return;
  }
  // A web page about a place: its title usually starts with the name.
  const title = text.split('\n').map((l) => l.trim()).find((l) => l && !/^https?:/i.test(l))?.split(/\s[|–—·-]\s|\s*[|·]\s*/)[0], q = r.kind === 'query' ? r.query : title;
  if (!q) return manual('GoTo found no place in what was shared.');
  const { found, exact } = await geocodeLoose(q, mapApi.center());
  if (!found.length) return manual(`Nothing found for “${q.slice(0, 60)}”.`);
  show(found, q);
  if (!exact) toast('These are the closest matches. Check that it is the right place.', 'info');
}
async function manual(why: string) {
  toast(`${why} Tap the spot on the map instead.`, 'info');
  const p = await pickOnMap('Tap the place to save');
  if (p) await addPoi({ ...p, source: 'map' });
}
export function showFound(found: Found[], title: string) {
  ui({ found, foundTitle: title, foundSel: null, poiId: null, routes: null, snap: 1, section: 'map', follow: false });
  const b = found.length === 1 && found[0].bbox ? found[0].bbox : bboxOf(found); if (b) mapApi.fit(b, 15);
}

/** Opens one result in the panel, with the rest one step back. */
export function openFound(list: Found[], title: string, r: Found) {
  ui({ found: list, foundTitle: title, foundSel: r.id, poiId: null, routes: null, snap: 1, section: 'map', follow: false });
  if (r.bbox) mapApi.fit(r.bbox, 15); else mapApi.fly(r, 15);
}

const low = (l: string) => (/^[A-Z]{2}/.test(l) ? l : l.toLowerCase());
/** Through Google when the user turned that on, otherwise, or if Google refuses, from the free map. */
async function findKind(k: (typeof KINDS)[number], b: [number, number, number, number], c: { lat: number; lon: number }, me: { lat: number; lon: number } | null) {
  if (googleOn()) try { return await googleArea(k, b, c, me); } catch (e) { toast(`${(e as Error).message} Showing the free map's places instead.`, 'error'); }
  return discoverArea(k, b, c, me);
}
/** A place found through Google is saved under a name of the user's own; Google allows only its id to be kept. */
export async function saveFromGoogle(f: Found, cat: string | null = null) {
  const have = Object.values(useData.getState().poi).find((p) => p.googleId === f.googleId); if (have) { openPoi(have.id); return toast('This place is already saved.', 'info'); }
  const name = await prompt('Name this place', 'Your name for it', f.label ?? '', 'Save place'); if (!name) return;
  const p = newPoi({ lat: f.lat, lon: f.lon, name, googleId: f.googleId, icon: f.kind && ICONS[f.kind] ? f.kind : undefined, source: 'search', categoryIds: cat ? [cat] : [] }); await save('poi', p); toast(`Saved ${name}`); openPoi(p.id);
}
export function SearchBox({ children }: { children?: React.ReactNode }) {
  const [open, setOpen] = useState(false), [q, setQ] = useState(''), [res, setRes] = useState<Found[]>([]), [state, setState] = useState<'idle' | 'busy' | 'none' | string>('idle'), input = useRef<HTMLInputElement>(null);
  const poi = useData((s) => s.poi), cats = useData((s) => s.category), { units } = useSettings();
  const parsed = q.trim() ? parseLocation(q) : null, direct = parsed && parsed.kind !== 'query' && parsed.kind !== 'none', mine = q.trim() && !direct ? Object.values(poi).filter((p) => matches(p, q)).slice(0, 6) : [];
  useEffect(() => {
    setRes([]); if (!open || direct || q.trim().length < 3) { setState('idle'); return; }
    const ab = new AbortController(); setState('busy');
    const t = setTimeout(() => geocodeArea(q.trim(), mapApi.bounds(), mapApi.center(), useLoc.getState().fix, ab.signal).then((r) => { setRes(r); setState(r.length ? 'idle' : 'none'); }).catch((e) => { if (!ab.signal.aborted) setState(e.message); }), 450);
    return () => { clearTimeout(t); ab.abort(); };
  }, [q, open, direct]);
  const close = () => { setOpen(false); setQ(''); input.current?.blur(); };
  const kind = async (k: (typeof KINDS)[number]) => {
    const b = mapApi.bounds(), c = mapApi.center(), me = useLoc.getState().fix; if (!b || !c) return;
    close(); toast(`Looking for ${low(k.label)} ${areaText()}`, 'info');
    try {
      const { found: f, widened } = await findKind(k, b, c, me); if (!f.length) return toast(`No ${low(k.label)} ${settings().searchKm ? areaText() : 'within 25 km'}.`, 'info');
      if (widened) toast(`No ${low(k.label)} in view. These are the nearest.`, 'info');
      ui({ found: f, foundTitle: k.label, foundSel: null, poiId: null, routes: null, snap: 1, section: 'map', follow: false });
      if (f.filter((p) => p.lon > b[0] && p.lon < b[2] && p.lat > b[1] && p.lat < b[3]).length < 3) { const x = bboxOf(f.slice(0, settings().searchKm ? 100 : 6)); if (x) mapApi.fit(x, 15); }
    } catch (e) { report(e); }
  };
  return (
    <div className="relative">
      <form className="flex items-center rounded-xl bg-panel shadow-[0_1px_4px_rgb(0_0_0/.28)]" role="search" onSubmit={(e) => { e.preventDefault(); if (direct) { const t = q; close(); void takeLocation(t).catch(report); } else if (res.length) { const t = q; close(); showFound(res, t); } }}>
        {open ? <button type="button" className="icon-btn" aria-label="Close search" onClick={close}><ArrowLeft size={21} /></button> : <span className="flex size-11 shrink-0 items-center justify-center text-muted"><SearchIcon size={20} /></span>}
        <input ref={input} data-search="map" className="h-12 min-w-0 flex-1 bg-transparent pt-0.5 outline-none placeholder:text-muted" placeholder="Search or paste a map link" aria-label="Search or paste a map link" value={q} onFocus={() => setOpen(true)} onChange={(e) => setQ(e.target.value)} enterKeyHint="search" autoComplete="off" />
        {q ? <button type="button" className="icon-btn" aria-label="Clear" onClick={() => { setQ(''); input.current?.focus(); }}><X size={20} /></button> : <>{!open && <button type="button" className="flex h-12 items-center gap-0.5 border-l border-line px-2.5 pt-0.5 text-sm font-bold" aria-expanded={open} aria-label="Find nearby" onClick={() => setOpen(true)}>Nearby<ChevronDown size={18} /></button>}{children}</>}
      </form>
      {open && (
        <div className="absolute inset-x-0 top-full z-30 mt-2 max-h-[62dvh] overflow-y-auto rounded-xl bg-panel py-1 shadow-xl">
          {!q.trim() && <><p className="px-3 pt-2 text-sm font-semibold text-muted">Find {areaText()} <button className="min-h-9 px-1 font-semibold text-go underline" onClick={() => { close(); ui({ section: 'settings', stats: false }); setTimeout(() => document.getElementById('search-area')?.scrollIntoView({ block: 'center' }), 60); }}>Change</button></p><div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-1.5 p-3">{KINDS.map((k) => { const I = ICONS[k.icon]; return <button key={k.id} className="flex min-h-17 flex-col items-center justify-center gap-1.5 rounded-lg bg-raised px-1 text-center text-[13px] leading-tight font-semibold active:bg-line" onClick={() => void kind(k)}><I size={22} className="shrink-0 text-go" aria-hidden />{k.label}</button>; })}</div><button className="row font-semibold" onClick={() => { close(); void pickOnMap('Tap the place to save').then((p) => p && addPoi({ ...p, source: 'map' })).catch(report); }}><MapPin size={20} /> Pick a place on the map</button></>}
          {direct && <button className="row font-semibold" onClick={() => { const t = q; close(); void takeLocation(t).catch(report); }}><MapPin size={20} className="shrink-0" />{parsed.kind === 'coords' ? `Show ${parsed.name ?? formatCoords(parsed)}` : 'Open this map link'}</button>}
          {mine.map((p) => <button key={p.id} className="row" onClick={() => { close(); openPoi(p.id); }}><Badge {...lookOf(p, cats)} /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="block truncate text-sm text-muted">{p.address ?? 'Saved place'}</span></span></button>)}
          {res.map((r) => <button key={r.id} className="row" onClick={() => { const t = q; close(); openFound(res, t, r); }}><MapPin size={22} className="mx-0.5 shrink-0 text-info" /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{r.name}</span><span className="block truncate text-sm text-muted">{r.address}</span></span><span className="num text-sm text-muted">{mapApi.center() && formatDistance(haversine(mapApi.center()!, r), units)}</span></button>)}
          {state === 'busy' && <p className="px-3 py-3 text-muted">Searching</p>}{state === 'none' && !mine.length && <Empty title="Nothing found">Check the spelling, or paste a map link.</Empty>}{!['idle', 'busy', 'none'].includes(state) && <p className="px-3 py-3 text-rec">{state}</p>}
        </div>
      )}
    </div>
  );
}

export function FoundPanel() {
  const { found, foundTitle, foundSel } = useUi(), { units } = useSettings(), [saving, setSaving] = useState<Found[] | null>(null), fix = useLoc((s) => s.fix), sel = found.find((f) => f.id === foundSel);
  const asPoi = (f: Found, cat: string | null) => newPoi({ lat: f.lat, lon: f.lon, name: f.name, address: f.address, city: f.city, region: f.region, country: f.country, website: f.website, phone: f.phone, source: f.id.startsWith('held:') ? 'map' : 'search', categoryIds: cat ? [cat] : [] });
  async function store(list: Found[], cat: string | null) {
    setSaving(null); if (list[0].googleId) return saveFromGoogle(list[0], cat);
    const have = Object.values(useData.getState().poi), fresh = list.filter((f) => !have.some((p) => p.name === f.name && haversine(p, f) < 40));
    if (list.length === 1) { const p = asPoi(list[0], cat); if (!fresh.length) return toast('You already have this place.', 'info'); await save('poi', p); toast(`Saved ${p.name}`); openPoi(p.id); return; }
    await saveMany(fresh.map((f): Change => ({ type: 'poi', data: asPoi(f, cat) }))); toast(`Saved ${fresh.length} places${fresh.length < list.length ? `, ${list.length - fresh.length} were already there` : ''}`); ui({ found: [], snap: 0 });
  }
  const Item = ({ f }: { f: Found }) => <button className="row border-b border-line" onClick={() => { ui({ foundSel: f.id }); mapApi.fly(f, 15); }}><Badge icon={f.kind && ICONS[f.kind] ? f.kind : 'pin'} color="#1D5FA8" /><span className="min-w-0 flex-1 py-1"><span className="block truncate font-semibold">{f.name}</span><span className="block truncate text-sm text-muted">{f.address ?? f.kind}</span></span>{fix && <span className="num text-sm text-muted">{formatDistance(haversine(fix, f), units)}</span>}</button>;
  if (sel) return (
    <div className="px-4 pb-6"><div className="flex items-start"><button className="icon-btn -ml-3" aria-label="Back to results" onClick={() => ui(found.length > 1 ? { foundSel: null } : { found: [], foundSel: null, snap: 0 })}><ArrowLeft /></button><div className="min-w-0 pt-2"><h2 className="text-xl leading-tight">{sel.name}</h2><p className="selectable text-muted">{sel.address}</p>{sel.id.startsWith('held:') && <p className="num text-sm text-muted">{formatCoords(sel)}</p>}</div></div>
      <div className="mt-3 grid grid-cols-2 gap-2"><button className="btn" onClick={() => setSaving([sel])}>Save place</button><button className="btn" onClick={() => { if (sel.bbox) mapApi.fit(sel.bbox); else mapApi.fly(sel, 13); ui({ found: [], foundSel: null, snap: 0 }); toast('Tap the search box to find hotels, chargers and more in this area.', 'info'); }}>Explore here</button></div>
      <div className="mt-4"><GoogleInfo of={sel} /><WebPhotos of={sel} /></div>
      {saving && <FolderPicker title="Save in folder" onClose={() => setSaving(null)} onPick={(c) => void store(saving, c).catch(report)} />}</div>
  );
  return (
    <div className="pb-4"><div className="flex items-center gap-1 px-4"><h2 className="flex-1 truncate text-lg">{foundTitle}</h2><span className="num text-muted">{found.length}</span><button className="icon-btn -mr-2" aria-label="Clear results" onClick={() => ui({ found: [], snap: 0 })}><X /></button></div>
      <div className="grid grid-cols-2 gap-2 px-4 pb-2"><button className="btn" onClick={() => { const k = KINDS.find((x) => x.label === foundTitle), b = mapApi.bounds(), c = mapApi.center(); if (k && b && c) void (found[0]?.googleId ? googleArea(k, b, c, null).then((x) => x.found) : discover(k, b, c)).then((f) => (f.length ? ui({ found: f }) : toast('Nothing found in this area.', 'info'))).catch(report); else if (c) void geocode(foundTitle, c).then((f) => showFound(f, foundTitle)).catch(report); }}>Search this area</button>{found[0]?.googleId ? <p className="self-center text-xs text-muted" translate="no">Google Maps</p> : <button className="btn" onClick={() => setSaving(found)}>Save all</button>}</div>
      {found.map((f) => <Item key={f.id} f={f} />)}{saving && <FolderPicker title={`Save ${saving.length} places in`} onClose={() => setSaving(null)} onPick={(c) => void store(saving, c).catch(report)} />}</div>
  );
}
