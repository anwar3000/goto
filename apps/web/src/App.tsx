import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, Cloud, CloudOff, Crosshair, Layers, LocateFixed, Map as MapIcon, MapPin, Maximize, Route, Settings as Gear, Star, type LucideIcon } from 'lucide-react';
import { useData } from './store/data.ts';
import { setPrefs, toast, ui, useUi, type Section } from './store/ui.ts';
import { useNav } from './store/nav.ts';
import { startLocation, useLoc } from './lib/location.ts';
import { useRec } from './lib/recorder.ts';
import { useSync } from './lib/sync.ts';
import { mapApi } from './lib/mapapi.ts';
import { useLayout } from './lib/layout.ts';
import { MAP_STYLES } from './lib/mapstyle.ts';
import { MapView, fitVisible } from './components/MapView.tsx';
import { Messages, Modal, Switch } from './components/Dialogs.tsx';
import { PlacesPanel, QuickFavorites } from './components/PlacesPanel.tsx';
import { PoiDetail } from './components/PoiDetail.tsx';
import { AddPlaceButton, JustAdded } from './components/AddPlace.tsx';
import { FoundPanel, SearchBox } from './components/Search.tsx';
import { usePower } from './lib/power.ts';
import { Welcome } from './components/Account.tsx';
import { ActionBar, AltRoutes, DriveBar, RoutePreview, SpeedChip, useTarget } from './components/Drive.tsx';
import { NearbyPanel, NearbyStrip } from './components/NearbyPanel.tsx';
import { TripsPanel } from './components/TripsPanel.tsx';
import { HistoryPanel } from './components/HistoryPanel.tsx';
import { ReplayBar } from './components/ReplayBar.tsx';
import { StatsPage } from './components/StatsPage.tsx';
import { SettingsPage } from './components/SettingsPage.tsx';

const SECTIONS: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: 'map', label: 'Map', icon: MapIcon }, { id: 'places', label: 'Places', icon: MapPin }, { id: 'trips', label: 'Trips', icon: Route },
  { id: 'history', label: 'History', icon: CalendarDays }, { id: 'favorites', label: 'Favorites', icon: Star }, { id: 'settings', label: 'Settings', icon: Gear },
];
const useMedia = (q: string) => { const [on, set] = useState(() => matchMedia(q).matches); useEffect(() => { const m = matchMedia(q), f = () => set(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, [q]); return on; };

function go(id: Section) {
  const s = useUi.getState();
  if (s.prefs.panelHidden && id !== 'map' && id !== 'settings') setPrefs({ panelHidden: false });
  if (id === 'settings') { ui({ section: id, stats: false }); return; }
  ui({ section: id, stats: false, poiId: null, editPoi: null, found: [], foundSel: null, routes: null, replay: null, snap: id === 'map' ? 0 : s.section === id && s.snap ? 0 : 1, ...(id !== s.section ? { tripId: null, tracks: [], stops: [] } : {}) });
}
function useContent(wide: boolean): ReactNode {
  const { section, poiId, found, routes } = useUi(), has = useData((s) => !!poiId && !!s.poi[poiId]), nav = useNav((s) => !!s.route);
  if (routes) return <RoutePreview />;
  if (nav && section === 'map') return <><AltRoutes /><NearbyPanel /></>;
  if (has) return <PoiDetail id={poiId!} />;
  if (found.length) return <FoundPanel />;
  if (section === 'trips') return <TripsPanel />;
  if (section === 'history') return <HistoryPanel />;
  if (section === 'favorites') return <PlacesPanel key="fav" favorites />;
  if (section === 'map' && !wide) return <><QuickFavorites /><PlacesPanel key="all" /></>;
  return <PlacesPanel key="all" />;
}

function SyncBadge() {
  const s = useSync(), online = useUi((x) => x.online), ok = s.account && s.state !== 'error' && online, left = s.pending.records + s.pending.points + s.pending.blobs;
  const label = !s.account ? 'Not signed in: data is on this device only' : !online ? 'Offline: changes are kept and uploaded later' : s.state === 'error' ? s.error : s.state === 'syncing' ? 'Synchronizing' : left ? `${left} items waiting to upload` : 'Everything is on your server';
  return <button className="icon-btn relative" aria-label={label} onClick={() => { toast(label, 'info'); if (!s.account) go('settings'); }}>{ok ? <Cloud size={21} /> : <CloudOff size={21} className="text-muted" />}{s.account && <span className={`absolute right-1.5 bottom-2 size-2.5 rounded-full border-2 border-panel ${ok ? (left ? 'bg-warn' : 'bg-go') : 'bg-rec'}`} />}</button>;
}
function RecBadge() {
  const { on, trackId, moving } = useRec(), live = !!trackId && moving;
  return on || trackId ? <button aria-label={live ? 'Recording' : 'Ready to record'} title={live ? 'Recording' : 'Records when you move'} className="flex size-12 items-center justify-center" onClick={() => go('history')}><span className={`size-4 rounded-full border-[2.5px] border-white shadow-[0_1px_4px_rgb(0_0_0/.55)] ${live ? 'bg-[#e5342b]' : 'bg-[#1fa463]'}`} /></button> : null;
}

function MapButtons() {
  const follow = useUi((s) => s.follow), status = useLoc((s) => s.status), [layers, setLayers] = useState(false), prefs = useUi((s) => s.prefs), key = useData((s) => s.settings.settings?.keys?.google);
  return (
    <div className="flex flex-col gap-2">
      <button className="map-btn" aria-label="Map layers" onClick={() => setLayers(true)}><Layers /></button>
      <button className="map-btn" aria-label="Show all places" onClick={fitVisible}><Maximize size={21} /></button>
      <button className="map-btn" aria-label="Go to my location" aria-pressed={follow} onClick={() => { void startLocation(); const f = useLoc.getState().fix; if (status === 'denied') toast('Location is turned off for GoTo. Allow it in the app permissions.', 'error'); if (f) mapApi.fly(f, 15, true); ui({ follow: true }); }}>{follow ? <LocateFixed className="text-info" /> : <Crosshair />}</button>
      {layers && <Modal title="Map layers" onClose={() => setLayers(false)}><div role="radiogroup" aria-label="Map">{MAP_STYLES.map((m) => <button key={m.id} role="radio" aria-checked={prefs.mapStyle === m.id} disabled={m.key && !key} onClick={() => setPrefs({ mapStyle: m.id })} className={`row rounded-lg ${prefs.mapStyle === m.id ? 'bg-sel' : ''}`}><span className="py-1"><span className="block font-semibold">{m.name}</span><span className="block text-sm text-muted">{m.note}</span></span></button>)}</div>
        <div className="mt-2 border-t border-line"><Switch on={prefs.traffic && !!key && prefs.mapStyle.startsWith('google')} set={(traffic) => { if (!key || !prefs.mapStyle.startsWith('google')) toast('Traffic comes with the Google maps. Add a Google key in Settings and choose one of them.', 'info'); else setPrefs({ traffic }); }} label="Live traffic" note="Google maps only" /></div></Modal>}
    </div>
  );
}

function Sheet({ children, contentKey, away }: { children: ReactNode; contentKey: string; away: boolean }) {
  const snap = useUi((s) => s.snap), ref = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), drag = useRef<{ y: number; h: number; t: number } | null>(null), short = useLayout() === 'short';
  const area = () => ref.current!.parentElement!.clientHeight, heights = () => { const h = area(); return [112, Math.round(h * 0.52), h - 76]; };
  const [h, setH] = useState(112), [live, setLive] = useState(false);
  useEffect(() => { const f = () => { if (!drag.current) setH(heights()[useUi.getState().snap]); }; f(); const ro = new ResizeObserver(f); ro.observe(ref.current!.parentElement!); return () => ro.disconnect(); }, [snap]);
  useEffect(() => { mapApi.setPad(short ? { bottom: 0, left: 340, top: 60 } : { bottom: Math.min(h, area() * 0.55), left: 0, top: 70 }); }, [h, short]);
  useEffect(() => { body.current?.scrollTo(0, 0); }, [contentKey]);
  const end = (y: number) => {
    const d = drag.current; if (!d) return; drag.current = null; setLive(false);
    const now = d.h + (d.y - y), v = (d.y - y) / (Date.now() - d.t), hs = heights(); let i = hs.reduce((b, x, j) => (Math.abs(x - now) < Math.abs(hs[b] - now) ? j : b), 0);
    if (Math.abs(d.y - y) < 6) i = snap === 2 ? 0 : snap + 1; else if (Math.abs(v) > 0.5) i = Math.max(0, Math.min(2, snap + Math.sign(v)));
    setH(hs[i]); ui({ snap: i as 0 | 1 | 2 });
  };
  return (
    <div ref={ref} style={{ ...(short ? {} : { height: h }), ...(away ? { visibility: 'hidden' } : {}) }} className={`absolute z-10 flex flex-col overflow-hidden bg-panel shadow-[0_-2px_12px_rgb(0_0_0/.25)] ${short ? 'inset-y-0 left-0 w-[340px]' : `inset-x-0 bottom-0 rounded-t-2xl ${live ? '' : 'transition-[height] duration-200'}`}`}>
      {!short && <button aria-label={snap === 2 ? 'Collapse panel' : 'Expand panel'} className="flex h-7 shrink-0 touch-none items-center justify-center" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, h, t: Date.now() }; setLive(true); }} onPointerMove={(e) => { const d = drag.current; if (d) setH(Math.max(60, Math.min(heights()[2], d.h + d.y - e.clientY))); }} onPointerUp={(e) => end(e.clientY)} onPointerCancel={(e) => end(e.clientY)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ui({ snap: snap === 2 ? 0 : ((snap + 1) as 1 | 2) }); } }}><span className="h-1.5 w-11 rounded-full bg-muted/60" /></button>}
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
    </div>
  );
}

function PickBanner() { const p = useUi((s) => s.pick); return p ? <div className="plate absolute inset-x-3 top-[calc(var(--sat)+10px)] z-40 mx-auto flex max-w-md items-center gap-2 py-2 pr-2 pl-4"><p className="flex-1 text-lg font-bold">{p.title}</p><button className="min-h-11 rounded-lg px-3 font-semibold underline" onClick={() => p.done(null)}>Cancel</button></div> : null; }

function MapArea({ dark, wide }: { dark: boolean; wide: boolean }) {
  const target = useTarget(), dock = useUi((s) => !!s.routes) || !!target;
  const nav = useNav((s) => !!s.route), planning = useUi((s) => !!s.routes), drawer = useUi((s) => !s.prefs.panelHidden) && wide, layout = useLayout(), replay = useUi((s) => !!s.replay), pick = useUi((s) => !!s.pick), snap = useUi((s) => s.snap), section = useUi((s) => s.section), content = useContent(wide), poiId = useUi((s) => s.poiId), busy = (nav && !planning) || replay || pick, short = layout === 'short', beside = short && !busy ? 348 : 0;
  const card = <><JustAdded />{replay && <ReplayBar />}</>;
  return (
    <main style={{ '--cover': wide || busy || short ? '0px' : snap === 0 ? '112px' : '52%', '--beside': `${beside}px` } as CSSProperties} className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
      <MapView dark={dark} /><PickBanner />
      {!pick && <div className="pointer-events-none absolute inset-x-0 top-0 z-20 space-y-2 p-2 [&>*]:pointer-events-auto" style={wide ? undefined : { paddingTop: 'calc(var(--sat) + 8px)', left: beside }}>
        {nav ? <div className="mx-auto max-w-xl"><DriveBar /></div> : !replay && (snap < 2 || wide || short) && <div className={wide ? 'flex items-start gap-2' : ''}><div className="max-w-lg flex-1"><SearchBox>{!wide && <SyncBadge />}</SearchBox></div></div>}
        {(snap < 2 || wide || short) && <div className="!pointer-events-none flex flex-wrap gap-2 [&>*]:pointer-events-auto">{!nav && <SpeedChip />}<RecBadge /><span className="ml-auto"><AddPlaceButton /></span></div>}
      </div>}
      {/* kept alive while hidden, so picking a spot or replaying a journey returns to the same place */}
      {!wide && (!nav || planning) && <Sheet away={busy} contentKey={`${section}${poiId}`}>{content}{dock && <div className="h-20" />}</Sheet>}
      {!wide && dock && !replay && !pick && <div className="absolute bottom-0 left-0 z-30 border-t border-line bg-panel p-2" style={{ width: short ? 348 : '100%', paddingBottom: nav ? 'calc(var(--sab) + 8px)' : 8 }}><ActionBar layout={layout} /></div>}
      {!pick && <div className="pointer-events-none absolute inset-x-0 z-10 px-3 transition-[bottom] duration-200" style={{ left: beside, bottom: wide || busy || short ? 42 : snap === 0 ? 148 : 'calc(52% + 34px)', display: !wide && !short && snap === 2 && !busy ? 'none' : undefined }}>
        {nav && !planning && !wide && <div className="pointer-events-auto"><AltRoutes strip /><NearbyStrip /></div>}
        <div className="mb-3 flex items-end justify-between [&>*]:pointer-events-auto"><div className="!pointer-events-none [&>*]:pointer-events-auto">{!drawer && !replay && (wide || !dock) && <ActionBar layout={layout} floating />}</div>{(wide || short || snap === 0 || busy) && <MapButtons />}</div>
        <div className="pointer-events-auto mx-auto max-w-md">{card}</div>
      </div>}
    </main>
  );
}

function Page({ title, back, children }: { title: string; back: () => void; children: ReactNode }) {
  return <div className="absolute inset-0 z-30 flex flex-col bg-panel" role="region" aria-label={title}><header className="flex items-center gap-1 px-2 pt-[calc(var(--sat)+4px)] wide:pt-1"><button className="icon-btn" aria-label="Back to the map" onClick={back}><ArrowLeft /></button><h2 className="pt-1 text-xl">{title}</h2></header><div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3">{children}</div></div>;
}

export function App() {
  const wide = useLayout() === 'wide', sysDark = useMedia('(prefers-color-scheme: dark)'), theme = useUi((s) => s.prefs.theme), saving = usePower((p) => p.saving), dark = saving || theme === 'dark' || (theme === 'system' && sysDark);
  const { section, stats, prefs, routes, poiId, found } = useUi(), nav = useNav((s) => !!s.route), content = useContent(wide), root = useRef<HTMLDivElement>(null), [w, setW] = useState(prefs.panel), side = useRef<HTMLDivElement>(null);
  useEffect(() => { document.documentElement.classList.toggle('dark', dark); }, [dark]);
  useEffect(() => { if (wide) mapApi.setPad({ top: 70, bottom: 40, left: 0, right: 0 }); }, [wide]);
  useEffect(() => { side.current?.scrollTo(0, 0); }, [section, poiId, routes]);
  // Minimized stays minimized until something is opened that needs the panel to be seen.
  const wanted = poiId ?? (routes ? 'route' : found.length && !nav ? found[0].id : null);
  useEffect(() => { if (wanted && useUi.getState().prefs.panelHidden) setPrefs({ panelHidden: false }); }, [wanted]);
  useEffect(() => { // Android's back button closes the top-most thing before leaving the app
    const back = (e: Event) => { const s = useUi.getState(); const o = s.pick ? (s.pick.done(null), true) : s.editPoi ? { editPoi: null } : s.stats ? { stats: false } : s.replay ? { replay: null } : s.routes ? { routes: null } : s.poiId ? { poiId: null } : s.found.length ? { found: [], foundSel: null } : s.tripId ? { tripId: null, tracks: [], stops: [] } : s.section !== 'map' ? { section: 'map' as const, snap: 0 as const } : null; if (!o) return; e.preventDefault(); if (o !== true) ui(o); };
    window.addEventListener('goto:back', back); return () => window.removeEventListener('goto:back', back);
  }, []);
  const resize = (x: number) => { const r = root.current!.getBoundingClientRect(); setW(Math.max(20, Math.min(40, ((x - r.left) / r.width) * 100))); };
  const page = section === 'settings' ? <Page title="Settings" back={() => go('map')}><SettingsPage /></Page> : stats ? <Page title="Travel statistics" back={() => ui({ stats: false })}><StatsPage /></Page> : null;
  const tabs = SECTIONS.map(({ id, label, icon: I }) => <button key={id} aria-current={section === id ? 'page' : undefined} onClick={() => go(id)} className={wide ? `flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 pt-0.5 text-sm font-bold ${section === id ? 'bg-plate text-white' : 'text-muted'}` : `flex min-w-0 flex-1 flex-col items-center gap-0.5 pt-1.5 pb-1 text-[11px] font-semibold ${section === id ? 'text-go' : 'text-muted'}`}><I size={wide ? 18 : 22} strokeWidth={section === id ? 2.6 : 2} aria-hidden /><span className="truncate">{label}</span></button>);

  if (wide) return (
    <div className="flex h-full flex-col" style={{ paddingLeft: 'var(--sal)', paddingRight: 'var(--sar)', paddingBottom: 'var(--sab)' }}>
      <header className="flex shrink-0 items-center gap-1 border-b border-line bg-panel px-2 pb-1" style={{ paddingTop: 'calc(var(--sat) + 4px)' }}><nav aria-label="Sections" className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto [scrollbar-width:none]">{tabs}</nav><SyncBadge /></header>
      <div ref={root} className="relative flex min-h-0 flex-1">
        {!prefs.panelHidden && <><aside style={{ width: `${w}%` }} className="side @container flex min-w-0 shrink-0 flex-col bg-panel" aria-label="Side panel"><div ref={side} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pt-1">{content}</div><div className="thumb shrink-0 border-t border-line p-2"><ActionBar layout="wide" /></div><p className="shrink-0 border-t border-line py-0.5 pt-1 text-center text-xs text-muted">GoTo {__VERSION__}</p></aside>
          <div role="separator" aria-orientation="vertical" aria-label="Resize side panel" aria-valuenow={Math.round(w)} aria-valuemin={20} aria-valuemax={40} tabIndex={0} className="relative z-20 w-2 shrink-0 cursor-col-resize touch-none bg-line after:absolute after:inset-y-0 after:-inset-x-2"
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX); }} onPointerUp={(e) => { const x = (e.clientX - root.current!.getBoundingClientRect().left) / root.current!.clientWidth; if (x < 0.12) { setPrefs({ panelHidden: true }); setW(prefs.panel); } else setPrefs({ panel: w }); }} onKeyDown={(e) => { const d = e.key === 'ArrowLeft' ? -2 : e.key === 'ArrowRight' ? 2 : 0; if (d) { const v = Math.max(20, Math.min(40, w + d)); setW(v); setPrefs({ panel: v }); } }}><span className="absolute top-1/2 left-1/2 h-10 w-1 -translate-1/2 rounded-full bg-muted" /></div></>}
        {<button aria-label={prefs.panelHidden ? 'Open side panel' : 'Minimize side panel'} aria-expanded={!prefs.panelHidden} onClick={() => setPrefs({ panelHidden: !prefs.panelHidden })} style={{ left: prefs.panelHidden ? 0 : `calc(${w}% + 8px)` }} className="absolute top-1/2 z-20 flex h-20 w-8 -translate-y-1/2 items-center justify-center rounded-r-xl bg-panel text-ink shadow-[2px_0_5px_rgb(0_0_0/.25)] active:bg-raised">{prefs.panelHidden ? <ChevronRight /> : <ChevronLeft />}</button>}
        <MapArea dark={dark} wide />{page}
      </div><Messages /><Welcome />
    </div>
  );
  return (
    <div className="flex h-full flex-col" style={{ paddingLeft: 'var(--sal)', paddingRight: 'var(--sar)' }}>
      <div className="relative flex min-h-0 flex-1"><MapArea dark={dark} wide={false} />{page}</div>
      {!nav && <nav aria-label="Sections" className="flex shrink-0 border-t border-line bg-panel" style={{ paddingBottom: 'var(--sab)' }}>{tabs}</nav>}<Messages /><Welcome />
    </div>
  );
}
