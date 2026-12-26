import { useEffect, useState } from 'react';
import { ArrowUp, CornerUpLeft, CornerUpRight, ExternalLink, Flag, MoveUpLeft, MoveUpRight, Navigation, RefreshCw, Undo2, Volume2, VolumeX, X } from 'lucide-react';
import { appleNavLink, formatDistance, formatDuration, geoUri, googleNavLink, wazeLink, type RouteStep } from '@goto/shared';
import { saveSettings, useSettings } from '../store/data.ts';
import { report, setPrefs, ui, useUi, toast } from '../store/ui.ts';
import { startDrive, stopDrive, useNav } from '../store/nav.ts';
import { useLoc } from '../lib/location.ts';
import { useRec } from '../lib/recorder.ts';
import { isNative, native } from '../lib/native.ts';
import { routeBounds } from '../lib/routing.ts';
import { mapApi } from '../lib/mapapi.ts';
import { clock, speedText, speedUnit } from '../lib/format.ts';
import { Modal, Switch } from './Dialogs.tsx';

function Arrow({ s, size }: { s: RouteStep | null; size: number }) {
  const p = { size, strokeWidth: 3, 'aria-hidden': true }, m = s?.modifier ?? '';
  if (!s || s.type === 'arrive' || s.type === 'waypoint') return <Flag {...p} />;
  if (s.type.includes('roundabout') || s.type === 'rotary') return <RefreshCw {...p} />;
  if (m === 'uturn') return <Undo2 {...p} />;
  if (m.includes('slight') || ['fork', 'merge', 'on ramp', 'off ramp'].includes(s.type)) return m.includes('left') ? <MoveUpLeft {...p} /> : m.includes('right') ? <MoveUpRight {...p} /> : <ArrowUp {...p} />;
  return m.includes('left') ? <CornerUpLeft {...p} /> : m.includes('right') ? <CornerUpRight {...p} /> : <ArrowUp {...p} />;
}
const GPS = { off: 'GPS off', searching: 'Finding GPS', good: 'GPS good', poor: 'GPS weak', denied: 'GPS not allowed', unavailable: 'No GPS here' };
const Dot = ({ s }: { s: keyof typeof GPS }) => <span className="size-2.5 shrink-0 rounded-full" style={{ background: s === 'good' ? '#5EE39B' : s === 'poor' || s === 'searching' ? '#FFC94D' : '#FF8A7E' }} aria-hidden />;

/** The overhead sign: next manoeuvre large, then the four numbers a driver glances at. */
export function DriveBar() {
  const { route, to, progress, arrived, rerouting } = useNav(), { speed, status, fix } = useLoc(), { units, voice } = useSettings(), [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 15000); return () => clearInterval(t); }, []);
  if (!route || !to) return null;
  const p = progress, live = status === 'good' || status === 'poor';
  return (
    <section aria-label="Navigation" className="plate p-3">
      <div className="flex min-h-16 items-center gap-3">
        {arrived ? <><Flag size={44} strokeWidth={3} /><p className="flex-1 text-2xl leading-tight font-extrabold">You have arrived at {to.name}</p></> : <>
          <Arrow s={p?.next ?? null} size={52} />
          <div className="min-w-0 flex-1"><p className="num text-3xl leading-none font-extrabold">{p ? formatDistance(p.toNext, units) : '––'}</p><p className="mt-1 line-clamp-2 text-lg leading-tight font-semibold">{rerouting ? 'Finding a new route' : p ? p.offRoute > 60 ? 'Off the route' : p.next?.text ?? 'Continue' : 'Waiting for GPS'}</p></div>
        </>}
        <div className="flex flex-col self-start"><button className="flex size-11 items-center justify-center" aria-label="End navigation" onClick={() => stopDrive(arrived)}><X /></button><button className="flex size-11 items-center justify-center" aria-label={voice ? 'Mute voice' : 'Turn on voice'} onClick={() => void saveSettings({ voice: !voice })}>{voice ? <Volume2 /> : <VolumeX />}</button></div>
      </div>
      <dl className="num mt-2 grid grid-cols-4 gap-1 border-t-2 border-white/40 pt-2 leading-tight">
        <Stat k={speedUnit(units)} v={live ? speedText(speed, units) : '––'} label="Speed" /><Stat k="to go" v={p ? formatDistance(p.remaining, units) : '––'} label="Distance to destination" />
        <Stat k="arrive" v={p ? clock(Date.now() + p.remainingMs) : '––'} label="Estimated arrival" /><Stat k="left" v={p ? formatDuration(p.remainingMs) : '––'} label="Remaining time" />
      </dl>
      <p className="mt-1 flex items-center gap-2 text-sm"><Dot s={status} />{GPS[status]}{live && fix?.acc != null && `, ± ${Math.round(fix.acc)} m`}</p>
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

export function RoutePreview() {
  const r = useUi((s) => s.routes)!, rec = useUi((s) => s.prefs.recordOnDrive), recording = useRec((s) => !!s.trackId), { units } = useSettings(), [other, setOther] = useState(false), cur = r.routes[r.sel];
  useEffect(() => { const t = setTimeout(() => mapApi.fit(routeBounds(cur)), 60); return () => clearTimeout(t); }, [cur]);
  return (
    <section aria-label="Route" className="px-4 pb-6">
      <div className="flex items-center"><h2 className="flex-1 truncate text-lg">To {r.to.name}</h2><button className="icon-btn -mr-2" aria-label="Close route" onClick={() => ui({ routes: null, snap: 0 })}><X /></button></div>
      <div role="radiogroup" aria-label="Routes" className="mb-3 space-y-1">{r.routes.map((x, i) => <button key={i} role="radio" aria-checked={i === r.sel} onClick={() => ui({ routes: { ...r, sel: i } })} className={`flex w-full items-center gap-3 rounded-lg border-2 px-3 py-2 text-left ${i === r.sel ? 'border-go bg-sel' : 'border-line'}`}><span className="num min-w-0 flex-1"><b className="text-lg">{formatDuration(x.duration * 1000)}</b><span className="block truncate text-sm text-muted">{x.summary || (i === 0 ? 'Fastest route' : `Route ${i + 1}`)}</span></span><span className="num shrink-0 text-right font-semibold whitespace-nowrap">{formatDistance(x.distance, units)}<span className="block text-sm font-normal text-muted">{clock(Date.now() + x.duration * 1000)}</span></span></button>)}</div>
      {recording ? <p className="mb-2 text-sm text-muted">This journey is already being recorded.</p> : <Switch on={rec} set={(v) => setPrefs({ recordOnDrive: v })} label="Record this journey" note="Adds the drive to your travel history" />}
      <button className="plate mt-2 flex min-h-16 w-full items-center justify-center gap-3 text-xl font-extrabold" onClick={() => void startDrive(rec).catch(report)}><Navigation className="fill-white" />Start navigation</button>
      <button className="btn mt-2 w-full" onClick={() => setOther(true)}><ExternalLink size={18} /> Google Maps or another app</button>
      <p className="mt-3 text-sm text-muted">Times are for free-flowing roads: {cur.provider} has no live traffic. Google Maps does.</p>
      <details className="mt-2"><summary className="min-h-10 cursor-pointer pt-2 font-semibold">Directions</summary><ol className="divide-y divide-line">{cur.steps.map((s, i) => <li key={i} className="flex items-center gap-3 py-2"><Arrow s={s} size={20} /><span className="flex-1">{s.text}</span><span className="num text-sm text-muted">{formatDistance(s.at, units)}</span></li>)}</ol></details>
      {other && <OpenElsewhere to={r.to} via={r.via} close={() => setOther(false)} />}
    </section>
  );
}
