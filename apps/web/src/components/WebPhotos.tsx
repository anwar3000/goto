import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Images } from 'lucide-react';
import { googleMapsLink } from '@goto/shared';
import { findPhotos, googlePhotos, type PhotoQuery, type WebPhoto } from '../lib/photos.ts';
import { isNative, native } from '../lib/native.ts';
import { useSettings } from '../store/data.ts';
import { Modal } from './Dialogs.tsx';

const open = (url: string) => { if (isNative) void native.openUrl({ url }); else window.open(url, '_blank', 'noopener'); };

/** Photos others have published of a place. With `ask`, nothing is loaded until the button is pressed. */
export function WebPhotos({ of, ask = false }: { of: PhotoQuery; ask?: boolean }) {
  const [want, setWant] = useState(!ask), [list, setList] = useState<WebPhoto[] | null>(null), [err, setErr] = useState(''), [at, setAt] = useState<number | null>(null), q = useRef(of), s = useSettings(), gkey = s.googlePhotos ? s.keys?.google : undefined, [note, setNote] = useState('');
  q.current = of; const key = `${of.name}|${of.lat}|${of.lon}`;
  useEffect(() => {
    if (!want) return;
    const ab = new AbortController(), t = setTimeout(() => ab.abort(), 20000); setList(null); setErr(''); setNote('');
    const google = gkey ? googlePhotos(q.current, gkey, ab.signal).catch((e) => { if (!ab.signal.aborted) setNote((e as Error).message); return [] as WebPhoto[]; }) : Promise.resolve([] as WebPhoto[]);
    Promise.all([google, findPhotos(q.current, ab.signal).catch(async (e) => { if ((await google).length) return [] as WebPhoto[]; throw e; })]).then(([a, b]) => setList([...a, ...b])).catch((e) => { if (!ab.signal.aborted) setErr((e as Error).message); else setErr('The photo service took too long. Try again.'); }).finally(() => clearTimeout(t));
    return () => { clearTimeout(t); ab.abort(); };
  }, [key, want, gkey]);
  // A name search finds the place on Google Maps; bare coordinates would only show an empty pin.
  const google = () => open(/^(Important Location|Selected spot)$/.test(of.name) ? googleMapsLink(of) : `https://www.google.com/maps/search/${encodeURIComponent(of.name)}/@${of.lat.toFixed(6)},${of.lon.toFixed(6)},17z`);
  if (!want) return <button className="btn w-full" onClick={() => setWant(true)}><Images size={17} />View photos</button>;
  const p = at !== null && list ? list[at] : null, step = (d: number) => setAt((i) => (i! + d + list!.length) % list!.length), direct = list?.filter((x) => !x.nearby).length ?? 0;
  return (
    <section aria-label="Photos from the web">
      {!list && !err && <p className="py-2 text-sm text-muted">Looking for photos</p>}
      {err && <p className="py-2 text-sm text-muted">{err}</p>}
      {note && <p className="py-1 text-sm text-warn">{note}</p>}
      {list?.length === 0 && <p className="py-2 text-sm text-muted">No free photos of this place yet.</p>}
      {list && list.length > 0 && <>
        <div className="flex snap-x gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">{list.map((x, i) => <button key={x.id} className="h-24 w-32 shrink-0 snap-start overflow-hidden rounded-lg bg-raised" aria-label={`Photo ${i + 1} of ${list.length}`} onClick={() => setAt(i)}><img src={x.thumb} alt="" loading="lazy" className="size-full object-cover" /></button>)}</div>
        {direct < list.length && <p className="mt-1 text-xs text-muted">{direct ? `${direct} of this place, then photos taken nearby` : 'Taken close by, so some may show something else'}</p>}
        {list[0].source === 'Google Maps' && <p className="mt-1 text-xs font-semibold text-muted">Google Maps</p>}
      </>}
      <button className="btn mt-2 w-full" onClick={google}><ExternalLink size={16} />More on Google Maps</button>
      {p && <Modal title={p.nearby ? 'Taken nearby' : of.name} wide onClose={() => setAt(null)}>
        <img src={p.large} alt={p.id.replace(/^File:|\.\w+$/g, '')} className="max-h-[60dvh] w-full rounded-lg bg-raised object-contain" />
        <div className="mt-2 flex items-center gap-2"><button className="icon-btn bg-raised" aria-label="Previous photo" disabled={list!.length < 2} onClick={() => step(-1)}><ChevronLeft /></button><p className="min-w-0 flex-1 text-center text-sm break-words text-muted">Photo: {[p.by, p.licence].filter(Boolean).join(', ')}, <button className="underline" onClick={() => open(p.page)}>{p.source}</button></p><button className="icon-btn bg-raised" aria-label="Next photo" disabled={list!.length < 2} onClick={() => step(1)}><ChevronRight /></button></div>
      </Modal>}
    </section>
  );
}
