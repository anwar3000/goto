import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Camera, Copy, Folder, Mic, Navigation, Pencil, Share2, Square, Star, Trash2 } from 'lucide-react';
import { formatCoords, formatDistance, formatDuration, googleMapsLink, visitsOf, type Media, type Poi } from '@goto/shared';
import { patch, save, saveMany, useData, useSettings } from '../store/data.ts';
import { confirm, pickOnMap, report, toast, ui, useUi } from '../store/ui.ts';
import { planDrive, useNav } from '../store/nav.ts';
import { db } from '../lib/db/index.ts';
import { mediaBlob } from '../lib/sync.ts';
import { isNative, native } from '../lib/native.ts';
import { deletePois, lookOf, toggleFavorite, useDistances } from '../lib/pois.ts';
import { folderPath, shrinkPhoto } from '../lib/files.ts';
import { clock, dayName } from '../lib/format.ts';
import { Badge } from './Icons.tsx';
import { Modal } from './Dialogs.tsx';
import { GoogleInfo } from './GoogleInfo.tsx';
import { WebPhotos } from './WebPhotos.tsx';
import { FolderPicker, LookPicker } from './PlacesPanel.tsx';

export async function copy(text: string, what: string) { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast('Copying is blocked here. Press and hold the text instead.', 'error'); } }
export async function share(title: string, text: string) {
  if (isNative) return native.shareText({ title, text });
  if (navigator.share) return navigator.share({ title, text }).catch(() => {});
  return copy(text, 'Link');
}
export async function addMedia(poiId: string, kind: Media['kind'], blob: Blob) {
  const m: Media = { id: crypto.randomUUID(), poiId, kind, mime: blob.type.split(';')[0], size: blob.size, createdAt: Date.now() };
  await db().putBlob(m.id, new Blob([blob], { type: m.mime }), false); // the file is safe before anything refers to it
  await save('media', m);
}
export const addPhotos = async (poiId: string, files: FileList | null) => { try { for (const f of files ?? []) await addMedia(poiId, 'photo', await shrinkPhoto(f)); if (files?.length) toast(files.length === 1 ? 'Photo added' : `${files.length} photos added`); } catch (e) { report(e); } };

export function VoiceButton({ poiId, className = 'btn' }: { poiId: string; className?: string }) {
  const rec = useRef<MediaRecorder | null>(null), [on, setOn] = useState(false);
  useEffect(() => () => { if (rec.current?.state === 'recording') rec.current.stop(); }, []);
  async function toggle() {
    if (rec.current?.state === 'recording') { rec.current.stop(); return; }
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: true }), parts: Blob[] = [], r = new MediaRecorder(st);
      r.ondataavailable = (e) => parts.push(e.data);
      r.onstop = () => { st.getTracks().forEach((t) => t.stop()); setOn(false); if (parts.length) void addMedia(poiId, 'audio', new Blob(parts, { type: r.mimeType })).then(() => toast('Voice note saved')).catch(report); };
      r.start(); rec.current = r; setOn(true);
      setTimeout(() => { if (r.state === 'recording') r.stop(); }, 5 * 60000);
    } catch { toast('GoTo is not allowed to use the microphone. Turn it on in the app permissions.', 'error'); }
  }
  return <button className={`${className} ${on ? 'btn-danger' : ''}`} onClick={() => void toggle()}>{on ? <><Square size={18} /> Stop and save</> : <><Mic size={18} /> Voice note</>}</button>;
}

function MediaItem({ m }: { m: Media }) {
  const [url, setUrl] = useState<string | null>(null), [err, setErr] = useState(false), [big, setBig] = useState(false);
  useEffect(() => { let u: string | null = null, live = true; mediaBlob(m.id).then((b) => { if (!live) return; if (b) setUrl(u = URL.createObjectURL(b)); else setErr(true); }).catch(() => live && setErr(true)); return () => { live = false; if (u) URL.revokeObjectURL(u); }; }, [m.id]);
  const del = async () => { if (await confirm(m.kind === 'photo' ? 'Delete this photo?' : 'Delete this voice note?', 'It is removed from all your devices.', 'Delete')) { await saveMany([{ type: 'media', id: m.id, deleted: true }]); await db().deleteBlob(m.id); setBig(false); } };
  if (err) return <div className="flex h-24 items-center justify-center rounded-lg bg-raised px-3 text-center text-sm text-muted">Not on this device yet</div>;
  if (m.kind === 'audio') return <div className="col-span-3 flex items-center gap-1">{url && <audio controls src={url} className="h-11 min-w-0 flex-1" />}<button className="icon-btn text-rec" aria-label="Delete voice note" onClick={() => void del()}><Trash2 size={18} /></button></div>;
  return <>{url && <button onClick={() => setBig(true)} aria-label="Open photo"><img src={url} alt="" className="h-24 w-full rounded-lg object-cover" /></button>}{big && <Modal title="Photo" wide onClose={() => setBig(false)}><img src={url!} alt="" className="w-full rounded-lg" /><button className="btn mt-3 text-rec" onClick={() => void del()}><Trash2 size={18} /> Delete photo</button></Modal>}</>;
}

export function PoiDetail({ id }: { id: string }) {
  const p = useData((s) => s.poi[id]), cats = useData((s) => s.category), media = useData((s) => s.media), stops = useData((s) => s.stop), { units } = useSettings();
  const [folders, setFolders] = useState(false), [busy, setBusy] = useState(false), driving = useNav((x) => !!x.route), editing = useUi((s) => s.editPoi === id), one = useMemo(() => (p ? [p] : []), [p]), d = useDistances(one)[id];
  const visits = useMemo(() => (p ? visitsOf(p, Object.values(stops)) : []), [p, stops]), mine = Object.values(media).filter((m) => m.poiId === id).sort((a, b) => a.createdAt - b.createdAt);
  if (!p) return null;
  if (editing) return <PoiEditor p={p} />;
  const place = [p.city, p.region, p.country].filter(Boolean).join(', ');
  return (
    <article className="@container px-3 pt-1 pb-6">
      <div className="flex items-center justify-between"><button className="icon-btn -ml-3" aria-label="Back" onClick={() => ui({ poiId: null })}><ArrowLeft size={22} /></button>
        <button className="icon-btn -mr-3" aria-label={p.favorite ? 'Remove from favorites' : 'Add to favorites'} aria-pressed={p.favorite} onClick={() => void toggleFavorite(p)}><Star size={22} className={p.favorite ? 'fill-warn text-warn' : ''} /></button></div>
      <h2 className="selectable text-xl leading-tight break-words">{p.name}</h2>
      {d?.m != null && <p className="num mt-1 font-semibold">{formatDistance(d.m, units)} away</p>}
      {place && <p className="text-sm break-words text-muted">{place}</p>}
      {driving ? <button className="plate my-3 flex min-h-16 w-full items-center justify-center gap-2.5 text-lg font-extrabold disabled:opacity-60" disabled={busy} onClick={() => { setBusy(true); void planDrive({ lat: p.lat, lon: p.lon, name: p.name, poiId: p.id }).catch(report).finally(() => setBusy(false)); }}><Navigation className="fill-white" />{busy ? 'Finding the way' : 'Drive here instead'}</button> : <div className="h-3" />}
      <div className="grid gap-2 @[160px]:grid-cols-3">
        {([['Edit', Pencil, () => ui({ editPoi: id })], ['Folders', Folder, () => setFolders(true)], ['Share', Share2, () => void share(p.name, `${p.name}\n${googleMapsLink(p)}`)]] as const).map(([label, I, run]) => <button key={label} className="flex min-h-11 min-w-0 items-center @[160px]:min-h-14 @[160px]:flex-col justify-center gap-1 rounded-lg bg-raised text-[12.5px] leading-none font-semibold" onClick={run}><I size={18} aria-hidden />{label}</button>)}
      </div>
      <div className="mt-3 empty:hidden"><GoogleInfo of={p} /></div>
      {(p.description || p.notes) && <p className="mt-4 whitespace-pre-wrap">{[p.description, p.notes].filter(Boolean).join('\n\n')}</p>}
      {(p.categoryIds.some((c) => cats[c]) || p.tags.length > 0) && <div className="mt-3 flex flex-wrap gap-1.5">{p.categoryIds.filter((c) => cats[c]).map((c) => <span key={c} className="inline-flex items-center gap-1.5 rounded-md bg-raised py-1 pr-2 pl-1 text-sm font-semibold"><Badge icon={cats[c].icon ?? 'folder'} color={cats[c].color} size={20} />{folderPath(c, cats)}</span>)}{p.tags.map((t) => <span key={t} className="rounded-md bg-raised px-2 py-1 text-sm">#{t}</span>)}</div>}
      <dl className="mt-4 border-t border-line">
        <Line k="Coordinates" v={formatCoords(p)} copyAs="Coordinates" />
        {p.address && <Line k="Address" v={p.address} copyAs="Address" />}
        {p.phone && <Line k="Phone" v={p.phone} href={`tel:${p.phone.replace(/[^+\d]/g, '')}`} />}{p.website && /^https?:/i.test(p.website) && <Line k="Website" v={p.website} href={p.website} />}
        <Line k="Saved" v={`${dayName(p.createdAt)}${p.accuracy !== undefined ? `, GPS ±\u00a0${Math.round(p.accuracy)}\u00a0m` : ''}`} />
      </dl>
      <div className="mt-3 grid gap-2 @[160px]:grid-cols-2"><button className="btn" onClick={() => void copy(p.name, 'Name')}><Copy size={15} />Name</button><button className="btn" onClick={() => void copy(googleMapsLink(p), 'Google Maps link')}><Copy size={15} />Map link</button></div>
      <h3 className="mt-6 mb-2">Photos and voice notes</h3>
      <div className="grid grid-cols-3 gap-2">{mine.map((m) => <MediaItem key={m.id} m={m} />)}</div>
      <div className="mt-2 grid gap-2 @[260px]:grid-cols-2"><label className="btn"><Camera size={18} /> Photo<input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => void addPhotos(id, e.target.files)} /></label><VoiceButton poiId={id} /></div>
      <h3 className="mt-6 mb-2">Photos from the web</h3><WebPhotos of={p} ask />
      <h3 className="mt-6 mb-1">Previous visits</h3>
      {visits.length ? <ol className="divide-y divide-line">{visits.map((v) => <li key={v.stopId} className="num py-2"><span className="font-semibold">{dayName(v.arriveAt, v.tzOffset)}</span><span className="block text-sm text-muted">Arrived {clock(v.arriveAt, v.tzOffset)}{v.departAt ? `, left ${clock(v.departAt, v.tzOffset)}, stayed ${formatDuration(v.departAt - v.arriveAt)}` : ', departure not recorded'}</span></li>)}</ol> : <p className="text-muted">None recorded. Visits appear here when you stop at this place while recording a journey.</p>}
      <button className="btn mt-6 text-rec" onClick={() => void deletePois([id])}><Trash2 size={18} /> Delete place</button>
      {folders && <Folders p={p} close={() => setFolders(false)} />}
    </article>
  );
}
/** Label above, value below at full width: long addresses and coordinates never break mid-word. */
const Line = ({ k, v, href, copyAs }: { k: string; v: string; href?: string; copyAs?: string }) => (
  <div className="flex items-center gap-1 border-b border-line py-2"><div className="min-w-0 flex-1"><dt className="text-xs text-muted">{k}</dt><dd className="num break-words">{href ? <a className="text-info underline" href={href} target="_blank" rel="noopener noreferrer">{v}</a> : v}</dd></div>
    {copyAs && <button className="icon-btn -mr-2 !w-9 text-muted" aria-label={`Copy ${copyAs.toLowerCase()}`} onClick={() => void copy(v, copyAs)}><Copy size={16} /></button>}</div>
);

function Folders({ p, close }: { p: Poi; close: () => void }) {
  const cats = useData((s) => s.category), [adding, setAdding] = useState(false), cur = useData((s) => s.poi[p.id]) ?? p;
  if (adding) return <FolderPicker title="Add to folder" onClose={() => setAdding(false)} onPick={(id) => { setAdding(false); if (id) void patch('poi', p.id, { categoryIds: [...new Set([...cur.categoryIds, id])] }); }} />;
  return <Modal title="In these folders" onClose={close}><p className="mb-2 text-muted">A place can be in several folders and is still stored once.</p>{Object.values(cats).sort((a, b) => folderPath(a.id, cats).localeCompare(folderPath(b.id, cats))).map((c) => { const on = cur.categoryIds.includes(c.id); return <label key={c.id} className="row !px-0"><input type="checkbox" className="size-6 accent-go" checked={on} onChange={() => void patch('poi', p.id, { categoryIds: on ? cur.categoryIds.filter((i) => i !== c.id) : [...cur.categoryIds, c.id] })} /><Badge icon={c.icon ?? 'folder'} color={c.color} size={24} /><span className="truncate">{folderPath(c.id, cats)}</span></label>; })}<div className="mt-3 flex gap-2"><button className="btn flex-1" onClick={() => setAdding(true)}>New folder</button><button className="btn btn-go flex-1" onClick={close}>Done</button></div></Modal>;
}

function PoiEditor({ p }: { p: Poi }) {
  const [f, setF] = useState(p), cats = useData((s) => s.category), look = lookOf(f, cats), close = () => ui({ editPoi: null });
  const [lat, setLat] = useState(p.lat.toFixed(6)), [lon, setLon] = useState(p.lon.toFixed(6)), [custom, setCustom] = useState(!!(p.icon || p.color)), [tags, setTags] = useState(p.tags.join(', '));
  const text = (k: keyof Poi, label: string, type = 'text') => <label className="block"><span className="label">{label}</span><input className="field" type={type} value={(f[k] as string) ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value || undefined })} /></label>;
  async function submit() {
    const la = Number(lat), lo = Number(lon);
    if (!lat.trim() || !lon.trim() || !(Math.abs(la) <= 90 && Math.abs(lo) <= 180)) return toast('Latitude must be −90 to 90 and longitude −180 to 180.', 'error');
    await save('poi', { ...f, name: f.name?.trim() || 'Important Location', lat: la, lon: lo, tags: [...new Set(tags.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean))], icon: custom ? f.icon : undefined, color: custom ? f.color : undefined, accuracy: la === p.lat && lo === p.lon ? p.accuracy : undefined });
    toast('Place saved'); close();
  }
  return (
    <form className="space-y-3 px-4 pt-2 pb-6" onSubmit={(e) => { e.preventDefault(); void submit().catch(report); }}>
      <h2 className="text-lg">Edit place</h2>
      {text('name', 'Name')}{text('shortName', 'Short name for the map')}
      <div className="grid grid-cols-2 gap-2"><label><span className="label">Latitude</span><input className="field num" inputMode="text" value={lat} onChange={(e) => setLat(e.target.value)} /></label><label><span className="label">Longitude</span><input className="field num" inputMode="text" value={lon} onChange={(e) => setLon(e.target.value)} /></label></div>
      <button type="button" className="btn w-full" onClick={() => void pickOnMap(`Tap the right spot for ${f.name}`).then((x) => { if (x) { setLat(x.lat.toFixed(6)); setLon(x.lon.toFixed(6)); } ui({ snap: 2 }); })}>Set position on the map</button>
      <label className="block"><span className="label">Description</span><textarea className="field py-2" rows={2} value={f.description ?? ''} onChange={(e) => setF({ ...f, description: e.target.value || undefined })} /></label>
      <label className="block"><span className="label">Notes</span><textarea className="field py-2" rows={3} value={f.notes ?? ''} onChange={(e) => setF({ ...f, notes: e.target.value || undefined })} /></label>
      <label className="block"><span className="label">Tags, separated by commas</span><input className="field" value={tags} onChange={(e) => setTags(e.target.value)} /></label>
      {text('address', 'Address')}<div className="grid grid-cols-2 gap-2">{text('city', 'City')}{text('region', 'Region')}</div>{text('country', 'Country')}{text('website', 'Website', 'url')}{text('phone', 'Phone', 'tel')}
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-6 accent-go" checked={custom} onChange={(e) => { setCustom(e.target.checked); if (e.target.checked) setF({ ...f, icon: f.icon ?? look.icon, color: f.color ?? look.color }); }} /> Use its own icon and color</label>
      {custom && <LookPicker icon={f.icon ?? look.icon} color={f.color ?? look.color} setIcon={(icon) => setF({ ...f, icon })} setColor={(color) => setF({ ...f, color })} />}
      <div className="sticky bottom-0 -mx-4 grid grid-cols-2 gap-2 bg-panel px-4 py-2"><button type="button" className="btn" onClick={close}>Cancel</button><button className="btn btn-go">Save place</button></div>
    </form>
  );
}
