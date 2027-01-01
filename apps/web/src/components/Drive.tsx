import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { ExternalLink, Flag, Navigation, OctagonX, Play, Search, Split, Volume2, VolumeX, X } from 'lucide-react';
import { NO_CHOICE, appleNavLink, formatDistance, formatDuration, geoUri, googleNavLink, viaRoads, wazeLink, stepsAhead, type Route, type RouteChoice } from '@goto/shared';
import { saveSettings, useSettings, useData } from '../store/data.ts';
import { report, setPrefs, ui, useUi, toast } from '../store/ui.ts';
import { driveNow, otherRoutes, planDrive, previewDrive, replan, showAlts, switchTo, startDrive, stopNavigation, takeRoute, useNav } from '../store/nav.ts';
import { useLoc } from '../lib/location.ts';
import { useRec } from '../lib/recorder.ts';
import { isNative, native } from '../lib/native.ts';
import { routeBounds } from '../lib/routing.ts';
import { mapApi } from '../lib/mapapi.ts';
import { clock, speedText, speedUnit } from '../lib/format.ts';
import type { Layout } from '../lib/layout.ts';
import { Arrow } from './Arrow.tsx';
import { Modal, Switch } from './Dialogs.tsx';

const GPS = { off: 'GPS off', searching: 'Finding GPS', good: 'GPS good', poor: 'GPS weak', denied: 'GPS not allowed', unavailable: 'No GPS here' };
const Dot = ({ s }: { s: keyof typeof GPS }) => <span className="size-2.5 shrink-0 rounded-full" style={{ background: s === 'good' ? '#5EE39B' : s === 'poor' || s === 'searching' ? '#FFC94D' : '#FF8A7E' }} aria-hidden />;

/** The overhead sign: next manoeuvre large, then the four numbers a driver glances at. */
export function DriveBar() {
  const { route, to, progress, arrived, rerouting, demo } = useNav(), gps = useLoc(), { status, fix } = gps, speed = demo ? demo.speed : gps.speed, { units } = useSettings(), [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 15000); return () => clearInterval(t); }, []);
  if (!route || !to) return null;
  const then = progress?.next && !arrived && !rerouting && progress.offRoute <= 60 ? stepsAhead(route, progress.next.at)[0] : undefined;
  const p = progress, live = !!demo || status === 'good' || status === 'poor';
  return (
    <section aria-label="Navigation" className="plate p-3">
      <div className="flex min-h-16 items-center gap-3">
        {arrived ? <><Flag size={44} strokeWidth={3} /><p className="flex-1 text-2xl leading-tight font-extrabold">You have arrived at {to.name}</p></> : <>
          <Arrow s={p?.next ?? null} size={52} />
          <div className="min-w-0 flex-1"><p className="num text-3xl leading-none font-extrabold">{p ? formatDistance(p.toNext, units) : '––'}</p><p className="mt-1 line-clamp-2 text-lg leading-tight font-semibold">{rerouting ? 'Finding a new route' : p ? p.offRoute > 60 ? 'Off the route' : p.next?.text ?? 'Continue' : 'Waiting for GPS'}</p></div>
        </>}
      </div>
      {then && p?.next && <p className="mt-2 flex items-center gap-2 text-base leading-tight"><span className="text-white/85">Then</span><Arrow s={then} size={22} /><span className="min-w-0 flex-1 truncate font-semibold">{then.text}</span><span className="num font-bold">{formatDistance(then.at - p.next.at, units)}</span></p>}
      <dl className="num mt-2 grid grid-cols-[auto_auto_auto_auto] justify-between gap-x-2 border-t-2 border-white/40 pt-2 leading-tight">
        <Stat k={speedUnit(units)} v={live ? speedText(speed, units) : '––'} label="Speed" /><Stat k="to go" v={p ? formatDistance(p.remaining, units) : '––'} label="Distance to destination" />
        <Stat k="arrive" v={p ? clock(Date.now() + p.remainingMs) : '––'} label="Estimated arrival" /><Stat k="left" v={p ? formatDuration(p.remainingMs) : '––'} label="Remaining time" />
      </dl>
      <p className="mt-1 flex items-center gap-2 text-sm">{demo ? <><Play size={15} className="fill-white" />Preview only, you are not moving</> : <><Dot s={status} />{GPS[status]}{live && fix?.acc != null && `, ± ${Math.round(fix.acc)} m`}</>}</p>
    </section>
  );
}
const Stat = ({ k, v, label }: { k: string; v: string; label: string }) => <div className="min-w-0"><dt className="sr-only">{label}</dt><dd className="truncate text-lg font-extrabold">{v}</dd><span aria-hidden className="block text-sm text-white/85">{k}</span></div>;

/** Speed and GPS state when just driving around, without a destination. */
export function SpeedChip() {
  const { speed, status, fix } = useLoc(), { units } = useSettings();
  if (status === 'off') return null;
  const live = status === 'good' || status === 'poor';
  return <div role="status" aria-label={GPS[status]} className="num inline-flex min-h-10 items-center gap-2 rounded-lg bg-plate px-3 pt-0.5 text-white shadow-md"><Dot s={status} />{live ? <>{speed !== null && <><b className="text-xl leading-none">{speedText(speed, units)}</b><span className="text-sm">{speedUnit(units)}</span></>}<span className="text-sm">± {Math.round(fix?.acc ?? 0)} m</span></> : <span className="text-sm font-semibold">{GPS[status]}</span>}</div>;
}

export function OpenElsewhere({ to, via = [], close }: { to: { lat: number; lon: number; name: string }; via?: { lat: number; lon: number }[]; close: () => void }) {
  const g = googleNavLink(to) + (via.length ? `&waypoints=${via.slice(0, 9).map((v) => `${v.lat},${v.lon}`).join('%7C')}` : '');
  const go = async (url: string) => { close(); if (isNative) { if (!(await native.openUrl({ url })).opened) toast('No app on this phone can open that.', 'error'); } else window.open(url, '_blank', 'noopener'); };
  return <Modal title="Navigate with another app" onClose={close}><div className="grid gap-2"><button className="btn" onClick={() => void go(g)}>Google Maps</button><button className="btn" onClick={() => void go(wazeLink(to))}>Waze</button>{isNative ? <button className="btn" onClick={() => void go(geoUri(to))}>Choose an app on this phone</button> : <button className="btn" onClick={() => void go(appleNavLink(to))}>Apple Maps</button>}</div>{via.length > 0 && <p className="mt-3 text-sm text-muted">{via.length > 9 ? 'Google Maps takes the first 9 stops only. ' : 'Google Maps gets all the stops. '}The others go straight to the last stop.</p>}</Modal>;
}

/** Goes to whichever search field fits the screen. The field takes the focus within the tap, or the keyboard would stay shut. */
export function openSearch(layout: Layout) {
  const s = useUi.getState(), drawer = layout === 'wide' && !s.prefs.panelHidden, driving = !!useNav.getState().route;
  flushSync(() => {
    if (driving) ui({ routes: null, section: 'map', stats: false, navSearch: !drawer, snap: 0 });
    else ui({ routes: null, poiId: null, editPoi: null, found: [], foundSel: null, stats: false, ...(drawer ? { section: 'places', tripId: null } : { snap: 0 }) });
  });
  document.querySelector<HTMLInputElement>(`input[data-search="${driving ? 'drive' : drawer ? 'panel' : 'map'}"]`)?.focus();
}
/** The place being looked at, which the big button drives to. */
export function useTarget() {
  const poi = useData((s) => s.poi), poiId = useUi((s) => s.poiId), editing = useUi((s) => s.editPoi), found = useUi((s) => s.found), sel = useUi((s) => s.foundSel), planning = useUi((s) => !!s.routes), driving = useNav((s) => !!s.route);
  if (planning || driving) return null;
  const p = poiId ? poi[poiId] : undefined, f = p ? undefined : found.find((x) => x.id === sel);
  return p ? (editing === p.id ? null : { lat: p.lat, lon: p.lon, name: p.name, poiId: p.id }) : f ? { lat: f.lat, lon: f.lon, name: f.name, as: f.googleId ? f.label : undefined } : null;
}
/** The other ways to the same place, one touch away during a drive. */
export function AltRoutes({ strip }: { strip?: boolean }) {
  const alts = useNav((s) => s.alts), left = useNav((s) => s.progress?.remainingMs ?? (s.route?.duration ?? 0) * 1000), arrived = useNav((s) => s.arrived), open = useUi((s) => s.altsOpen), { units } = useSettings();
  if (!open || arrived) return null;
  const than = (ms: number) => (Math.abs(ms - left) < 60000 ? 'Same time' : `${formatDuration(Math.abs(ms - left))} ${ms > left ? 'longer' : 'shorter'}`), name = (r: Route) => (r.back ? 'The way you came' : r.summary || viaRoads(r) || 'Another road');
  return (
    <section aria-label="Other ways" className={strip ? '-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none]' : 'border-b border-line px-3 pt-2 pb-3'}>
      {!strip && <div className="mb-1.5 flex items-center gap-1.5"><Split size={15} strokeWidth={3} /><h3 className="flex-1 text-sm">Other ways</h3><button className="icon-btn -my-1.5 -mr-2" aria-label="Close other ways" onClick={() => ui({ altsOpen: false })}><X size={20} /></button></div>}
      {!alts.length && <p className={strip ? 'chip !min-h-12 !rounded-xl font-normal shadow-md' : 'py-2 text-sm text-muted'}>Looking for other ways</p>}
      <div className={strip ? 'contents' : 'space-y-1.5'}>{alts.map((a, i) => <button key={i} onClick={() => switchTo(a)} className={strip ? 'chip !min-h-12 !rounded-xl shadow-md' : 'block min-h-12 w-full rounded-lg bg-raised px-2.5 py-2 text-left active:bg-line'}>
        {strip && <Split size={18} className="shrink-0" />}<span className={strip ? 'font-bold' : 'num flex flex-wrap items-baseline justify-between gap-x-2'}><b className="leading-tight">{than(a.ms)}</b>{!strip && <span className="text-sm">{formatDistance(a.m, units)}</span>}</span><span className={strip ? 'max-w-32 truncate font-normal' : 'line-clamp-2 text-sm text-muted'}>{name(a.route)}</span></button>)}
        <button className={strip ? 'chip !min-h-12 !rounded-xl shadow-md' : 'btn w-full !min-h-11 text-sm'} onClick={() => void otherRoutes().catch(report)}>Route options</button>{strip && <button className="chip !min-h-12 !rounded-xl shadow-md" aria-label="Close other ways" onClick={() => ui({ altsOpen: false })}><X size={18} /></button>}</div>
    </section>
  );
}
/** Search, voice and the one big button, where the left thumb rests. */
export function ActionBar({ layout, floating }: { layout: Layout; floating?: boolean }) {
  const demo = useNav((s) => !!s.demo), driving = useNav((s) => !!s.route), planning = useUi((s) => !!s.routes), busyPlan = useUi((s) => !!s.routes?.busy), rec = useUi((s) => s.prefs.recordOnDrive), { voice } = useSettings(), [busy, setBusy] = useState(false);
  const small = `flex size-14 shrink-0 items-center justify-center rounded-xl active:bg-line ${floating ? 'bg-panel shadow-[0_1px_5px_rgb(0_0_0/.4)]' : 'bg-raised'}`, big = 'flex min-h-14 flex-1 whitespace-nowrap items-center justify-center gap-2 rounded-xl px-4 pt-0.5 text-lg leading-tight font-extrabold';
  const altsOpen = useUi((s) => s.altsOpen), target = useTarget(), idle = !driving && !planning, wideSearch = idle && !floating && !target;
  return (
    <div role="group" aria-label="Quick actions" className={`flex gap-2 ${floating ? '' : 'flex-wrap'}`}>
      <button className={wideSearch ? `${big} bg-raised active:bg-line` : small} aria-label="Search for a place" onClick={() => openSearch(layout)}><Search size={24} />{wideSearch && 'Search'}</button>
      {target && <button className={small} aria-label="Choose a route" disabled={busy} onClick={() => { setBusy(true); void planDrive(target).catch(report).finally(() => setBusy(false)); }}><Split size={24} /></button>}
      {target && <button className={`${big} bg-plate text-white active:brightness-110 disabled:opacity-70`} disabled={busy} onClick={() => { setBusy(true); void driveNow(target, rec).catch(report).finally(() => setBusy(false)); }}><Navigation size={22} className="shrink-0 fill-white" />{busy ? 'Finding the way' : 'Drive me'}</button>}
      {!idle && <button className={small} aria-label={voice ? 'Mute voice' : 'Turn on voice'} aria-pressed={voice} onClick={() => void saveSettings({ voice: !voice })}>{voice ? <Volume2 size={24} /> : <VolumeX size={24} className="text-rec" />}</button>}
      {driving && !planning && !demo && <button className={small} aria-label="Other routes" aria-pressed={altsOpen} aria-busy={busy} disabled={busy} onClick={() => { if (altsOpen) return ui({ altsOpen: false }); setBusy(true); void showAlts().catch((e) => { ui({ altsOpen: false }); report(e); }).finally(() => setBusy(false)); }}><Split size={24} className={busy ? 'animate-pulse' : ''} /></button>}
      {planning ? <button className={`${big} bg-plate text-white active:brightness-110`} disabled={busyPlan} onClick={() => { if (driving) takeRoute(); else void startDrive(rec).catch(report); }}><Navigation size={22} className="shrink-0 fill-white" />{driving ? 'Use this route' : 'Start navigation'}</button>
        : driving && <button className={`${big} btn-danger ${floating ? 'shadow-[0_2px_8px_rgb(0_0_0/.35)]' : ''}`} onClick={stopNavigation}><OctagonX size={22} className="shrink-0" />{demo ? 'End preview' : 'Stop'}</button>}
    </div>
  );
}
const Chip = ({ on, set, role, children }: { on: boolean; set: () => void; role: 'radio' | 'switch'; children: string }) => <button role={role} aria-checked={on} onClick={set} className={`min-h-12 w-full rounded-lg border-2 px-2 py-1 text-left text-sm leading-tight font-semibold ${on ? 'border-go bg-sel' : 'border-line'}`}>{children}</button>;
function RouteChoices() {
  const c = useSettings().routeChoice ?? NO_CHOICE, set = (p: Partial<RouteChoice>) => void saveSettings({ routeChoice: { ...c, ...p } }).then(replan).catch(report);
  return (
    <div className="@container mb-3"><div className="grid gap-1.5 @[340px]:grid-cols-2">
      <div role="radiogroup" aria-label="Kind of route" className="grid grid-cols-2 gap-1.5"><Chip role="radio" on={c.prefer === 'fastest'} set={() => set({ prefer: 'fastest' })}>Fastest</Chip><Chip role="radio" on={c.prefer === 'wide'} set={() => set({ prefer: 'wide' })}>Wider roads</Chip></div>
      <div className="grid grid-cols-2 gap-1.5"><Chip role="switch" on={c.avoidTolls} set={() => set({ avoidTolls: !c.avoidTolls })}>Avoid tolls</Chip><Chip role="switch" on={c.avoidNarrow} set={() => set({ avoidNarrow: !c.avoidNarrow })}>Avoid narrow roads</Chip></div>
    </div></div>
  );
}
export function RoutePreview() {
  const r = useUi((s) => s.routes)!, rec = useUi((s) => s.prefs.recordOnDrive), recording = useRec((s) => !!s.trackId), driving = useNav((s) => !!s.route), { units, routeChoice } = useSettings(), [other, setOther] = useState(false), cur = r.routes[r.sel];
  useEffect(() => { const t = setTimeout(() => mapApi.fit(routeBounds(cur)), 60); return () => clearTimeout(t); }, [cur.points]);
  const quickest = Math.min(...r.routes.map((x) => x.duration)), noTolls = routeChoice?.avoidTolls;
  const about = (x: Route) => [x.roads && `${Math.round(x.roads.main / Math.max(1, x.roads.total) * 100)}% main roads`, x.roads && x.roads.small > 100 && `${formatDistance(x.roads.small, units)} small roads`, x.toll ? 'tolls' : x.toll === false && noTolls ? 'no tolls' : ''].filter(Boolean).join(', ').replace(/^./, (l) => l.toUpperCase());
  return (
    <section aria-label="Route" className="px-3 pb-6">
      <div className="flex items-center"><h2 className="flex-1 truncate text-lg">To {r.to.name}</h2><button className="icon-btn -mr-2" aria-label="Close route" onClick={() => ui({ routes: null, snap: 0, ...(driving ? { follow: true } : {}) })}><X /></button></div>
      <RouteChoices />
      <div role="radiogroup" aria-label="Routes" aria-busy={r.busy} className={`mb-3 space-y-1.5 ${r.busy ? 'opacity-50' : ''}`}>{r.routes.map((x, i) => <button key={i} role="radio" aria-checked={i === r.sel} disabled={r.busy} onClick={() => ui({ routes: { ...r, sel: i } })} className={`block w-full rounded-lg border-2 px-2.5 py-2 text-left ${i === r.sel ? 'border-go bg-sel' : 'border-line'}`}>
        <span className="num flex flex-wrap items-baseline justify-between gap-x-2"><b className="text-lg leading-tight">{formatDuration(x.duration * 1000)}</b><span className="text-sm font-semibold">{formatDistance(x.distance, units)}</span></span>
        {i === 0 ? <span className="block text-sm font-bold text-go">{x.back ? 'The way you came' : 'Best for you'}</span> : <span className="block text-sm font-semibold">{x.duration === quickest ? 'Quickest' : Math.abs(x.duration - r.routes[0].duration) < 60 ? 'About the same time' : `${formatDuration(Math.abs(x.duration - r.routes[0].duration) * 1000)} ${x.duration > r.routes[0].duration ? 'longer' : 'shorter'}`}</span>}
        <span className="line-clamp-2 text-sm text-muted">{x.summary || viaRoads(x) || `Route ${i + 1}`}</span>{about(x) && <span className="num block text-sm text-muted">{about(x)}</span>}</button>)}</div>
      {cur.back && <p className="mb-3 text-sm"><b>Watch the road signs.</b> GoTo cannot tell which roads are one-way on a recorded path.</p>}
      {r.ignored && <p role="alert" className="mb-3 text-sm text-rec">Your choices above could not be applied just now, so these are ordinary routes.</p>}
      {noTolls && cur.toll && <p className="mb-3 text-sm text-rec">No way around the toll was found.</p>}
      {driving ? null : recording ? <p className="mb-2 text-sm text-muted">This journey is already being recorded.</p> : <Switch on={rec} set={(v) => setPrefs({ recordOnDrive: v })} label="Record this journey" note="Adds the drive to your travel history" />}
      <button className="btn mt-2 w-full" disabled={r.busy} onClick={previewDrive}><Play size={18} /> Preview the turns</button>
      <button className="btn mt-2 w-full" onClick={() => setOther(true)}><ExternalLink size={18} /> Google Maps or another app</button>
      <p className="mt-3 text-sm text-muted">{cur.back ? 'The time is how long you were moving on the way here. Turns are read from the shape of your recording, so they have no street names.' : `Road widths are seldom on the map, so GoTo goes by the kind of road and its lanes. Times are for free-flowing roads: ${cur.provider} has no live traffic. Google Maps does.`}</p>
      <details className="mt-2"><summary className="min-h-10 cursor-pointer pt-2 font-semibold">Directions</summary><ol className="divide-y divide-line">{cur.steps.map((s, i) => <li key={i} className="flex items-center gap-3 py-2"><Arrow s={s} size={20} /><span className="flex-1">{s.text}</span><span className="num text-sm text-muted">{formatDistance(s.at, units)}</span></li>)}</ol></details>
      {other && <OpenElsewhere to={r.to} via={r.via} close={() => setOther(false)} />}
    </section>
  );
}
