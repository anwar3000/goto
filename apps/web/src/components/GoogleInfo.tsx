import { useEffect, useRef, useState } from 'react';
import { Globe, Info, Phone, Star, Zap } from 'lucide-react';
import type { LatLon } from '@goto/shared';
import { googleId, googleInfo, googleOn, type GoogleInfo as Data } from '../lib/google.ts';
import { ago } from '../lib/format.ts';
import { isNative, native } from '../lib/native.ts';
import { saveSettings, useSettings } from '../store/data.ts';
import { confirm, report } from '../store/ui.ts';

const open = (url: string) => { if (isNative) void native.openUrl({ url }); else window.open(url, '_blank', 'noopener'); };

/** Hours, rating, phone, chargers and reviews. Loads by itself for places found through Google, otherwise when asked, since each look counts. */
export function GoogleInfo({ of }: { of: LatLon & { name: string; googleId?: string } }) {
  const s = useSettings(), on = !!s.googlePhotos && !!s.keys?.google, [want, setWant] = useState(!!of.googleId), [d, setD] = useState<Data | null>(null), [err, setErr] = useState(''), q = useRef(of);
  q.current = of; const key = `${of.googleId ?? ''}|${of.name}|${of.lat}|${of.lon}`;
  useEffect(() => { setWant(!!q.current.googleId); setD(null); setErr(''); }, [key]);
  useEffect(() => {
    if (!on || !want || !googleOn()) return;
    const ab = new AbortController(), t = setTimeout(() => ab.abort(), 20000); let live = true;
    void (async () => { try { const id = q.current.googleId ?? await googleId(q.current, ab.signal); if (!id) throw new Error('Google does not know this place by that name.'); const r = await googleInfo(id, ab.signal); if (live) setD(r); } catch (e) { if (live) setErr(ab.signal.aborted ? 'Google took too long. Try again.' : (e as Error).message); } finally { clearTimeout(t); } })();
    return () => { live = false; clearTimeout(t); ab.abort(); };
  }, [key, on, want]);
  if (!s.keys?.google) return null;
  if (!on) return <button className="btn mb-3 w-full" onClick={() => void confirm('Turn on Google information?', 'Shows opening hours, ratings, reviews, photos and free chargers. Your key needs “Places API (New)”. Google gives a free monthly amount and charges after it; GoTo stops before that on this device.', 'Turn on', false).then(async (ok) => { if (ok) { await saveSettings({ googlePhotos: true }); setWant(true); } }).catch(report)}><Info size={17} />Google information</button>;
  if (!want) return <button className="btn mb-3 w-full" onClick={() => setWant(true)}><Info size={17} />Hours, rating and reviews</button>;
  if (err) return <p role="alert" className="mb-3 text-sm text-warn">{err}</p>;
  if (!d) return <p className="mb-3 text-sm text-muted">Asking Google</p>;
  const at = Math.max(0, ...d.chargers.map((c) => c.at ?? 0));
  return (
    <section aria-label="Google information" className="mb-4 rounded-xl bg-raised p-3 text-sm">
      {(d.rating || d.type) && <p className="num flex flex-wrap items-center gap-x-1.5">{d.rating && <><b className="text-base">{d.rating.toFixed(1)}</b><Star size={16} className="fill-[#F2B01E] text-[#F2B01E]" aria-label="stars" /><span className="text-muted">({d.ratings?.toLocaleString('en')})</span></>}<span>{d.type}</span></p>}
      {d.closed ? <p className="mt-1 font-bold text-rec">{d.closed === 'ever' ? 'Closed for good' : 'Closed for now'}</p> : d.openNow !== undefined && (d.hours.length ? <details className="mt-1"><summary className={`min-h-9 cursor-pointer pt-1.5 font-bold ${d.openNow ? 'text-go' : 'text-rec'}`}>{d.openNow ? 'Open now' : 'Closed now'}</summary><ul className="pb-1">{d.hours.map((h) => <li key={h}>{h}</li>)}</ul></details> : <p className={`mt-1 font-bold ${d.openNow ? 'text-go' : 'text-rec'}`}>{d.openNow ? 'Open now' : 'Closed now'}</p>)}
      {d.chargers.length > 0 && <div className="mt-2 border-t border-line pt-2"><h3 className="mb-1 flex items-center gap-1.5 text-sm"><Zap size={15} />Chargers</h3><ul className="space-y-1">{d.chargers.map((c, i) => <li key={i} className="num flex flex-wrap items-baseline justify-between gap-x-2"><span>{c.type}{c.kw ? `, ${Math.round(c.kw)} kW` : ''}</span><b className={c.free ? 'text-go' : c.free === 0 ? 'text-rec' : 'font-normal text-muted'}>{c.free !== undefined ? `${c.free} of ${c.count} free` : `${c.count} ${c.count === 1 ? 'plug' : 'plugs'}`}</b>{!!c.broken && <span className="w-full text-xs text-rec">{c.broken} out of service</span>}</li>)}</ul>{at > 0 && <p className="mt-1 text-xs text-muted">Reported {ago(at)}</p>}</div>}
      {(d.phone || d.website) && <div className="mt-2 grid grid-cols-2 gap-1.5">{d.phone && <a className="btn !bg-panel !px-1" href={`tel:${d.phone.replace(/[^\d+]/g, '')}`}><Phone size={16} />Call</a>}{d.website && <button className="btn !bg-panel !px-1" onClick={() => open(d.website!)}><Globe size={16} />Website</button>}</div>}
      {d.reviews.length > 0 && <details className="mt-1"><summary className="min-h-11 cursor-pointer pt-2.5 font-semibold">{d.reviews.length === 1 ? '1 review' : `${d.reviews.length} reviews, most relevant first`}</summary><ul className="space-y-3">{d.reviews.map((r, i) => <li key={i}><button className="text-left font-semibold underline" onClick={() => open(r.page)}>{r.by}</button><p className="num text-xs text-muted">{r.stars} of 5, {r.when}</p><p className="break-words">{r.text}</p></li>)}</ul></details>}
      <button className="mt-1 min-h-9 text-xs text-muted" translate="no" onClick={() => open(d.page)}>Google Maps</button>
    </section>
  );
}
