import { useEffect, useMemo } from 'react';
import { Pause, Play, X } from 'lucide-react';
import { formatDistance, journeyStats, sampleTrack } from '@goto/shared';
import { useData, useSettings } from '../store/data.ts';
import { ui, useUi } from '../store/ui.ts';
import { clock, speedText, speedUnit } from '../lib/format.ts';

/** At 1x, a minute of travel passes every second. */
const BASE = 60;
export function ReplayBar() {
  const r = useUi((s) => s.replay), shown = useUi((s) => s.tracks.find((t) => t.id === s.replay?.trackId)), track = useData((s) => (r ? s.track[r.trackId] : undefined)), stopsById = useData((s) => s.stop), { units } = useSettings();
  const pts = shown?.points, playing = r?.playing, rate = r?.rate;
  // Distance to each point, measured once with the same rules as the journey total.
  const cum = useMemo(() => { if (!pts?.length) return []; const total = journeyStats(pts).distance; let d = 0; const raw = pts.map((p, i) => (i ? d += Math.hypot((p.lat - pts[i - 1].lat) * 111195, (p.lon - pts[i - 1].lon) * 111195 * Math.cos(p.lat * Math.PI / 180)) : 0)); return raw.map((x) => (d ? x * total / d : 0)); }, [pts]);
  useEffect(() => {
    if (!playing || !pts?.length || !rate) return;
    let last = performance.now(), h = 0;
    const end = pts.at(-1)!.t;
    const tick = (now: number) => {
      const cur = useUi.getState().replay; if (!cur?.playing) return;
      const t = Math.min(end, cur.t + Math.min(200, now - last) * BASE * rate); last = now;
      ui({ replay: { ...cur, t, playing: t < end } }); h = requestAnimationFrame(tick);
    };
    h = requestAnimationFrame(tick); return () => cancelAnimationFrame(h);
  }, [playing, rate, pts]);
  if (!r || !track || !pts?.length) return null;
  const a = pts[0].t, b = pts.at(-1)!.t, s = sampleTrack(pts, r.t)!, stops = Object.values(stopsById).filter((x) => x.trackId === r.trackId), here = stops.find((x) => r.t >= x.arriveAt && r.t <= (x.departAt ?? b)), set = (o: Partial<typeof r>) => ui({ replay: { ...r, ...o } });
  return (
    <section aria-label="Journey replay" className="rounded-2xl bg-panel p-3 shadow-[0_2px_12px_rgb(0_0_0/.35)]">
      <div className="flex items-center gap-2"><button className="flex size-12 shrink-0 items-center justify-center rounded-full bg-go text-go-ink" aria-label={r.playing ? 'Pause' : 'Play'} onClick={() => set(r.t >= b ? { t: a, playing: true } : { playing: !r.playing })}>{r.playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}</button>
        <div className="num min-w-0 flex-1 leading-tight"><p className="text-lg font-extrabold">{clock(r.t, track.tzOffset)}</p><p className="truncate text-sm text-muted">{here ? `Stopped at ${here.name ?? here.address?.split(',')[0] ?? 'a stop'} since ${clock(here.arriveAt, here.tzOffset)}` : `${speedText(s.speed, units)} ${speedUnit(units)}, ${formatDistance(cum[s.index] ?? 0, units)} of ${formatDistance(track.distance, units)}`}</p></div>
        <button className="icon-btn" aria-label="Close replay" onClick={() => ui({ replay: null, snap: 1 })}><X /></button></div>
      <div className="relative mt-1"><input type="range" className="h-9 w-full accent-go" aria-label="Position in the journey" aria-valuetext={clock(r.t, track.tzOffset)} min={a} max={b} step={1000} value={r.t} onChange={(e) => set({ t: +e.target.value, playing: false })} />{stops.map((x) => <span key={x.id} className="pointer-events-none absolute top-1 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-ink" style={{ left: `${Math.min(100, Math.max(0, ((x.arriveAt - a) / (b - a || 1)) * 100))}%` }} />)}</div>
      <div className="flex gap-1" role="radiogroup" aria-label="Playback speed">{([1, 2, 5, 10] as const).map((x) => <button key={x} role="radio" aria-checked={r.rate === x} className={`num min-h-10 flex-1 rounded-lg pt-0.5 font-bold ${r.rate === x ? 'bg-go text-go-ink' : 'bg-raised'}`} onClick={() => set({ rate: x })}>{x}x</button>)}</div>
    </section>
  );
}
