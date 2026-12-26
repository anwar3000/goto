import { useState } from 'react';
import { Camera, Check, MapPinPlus, Star } from 'lucide-react';
import { formatCoords, formatDistance, haversine, type Poi } from '@goto/shared';
import { newPoi, patch, remove, save, update, useData, useSettings } from '../store/data.ts';
import { pickOnMap, prompt, report, toast, ui } from '../store/ui.ts';
import { freshFix } from '../lib/location.ts';
import { reverse } from '../lib/places.ts';
import { mergePois, nearbyDuplicate, openPoi, toggleFavorite } from '../lib/pois.ts';
import { FolderPicker } from './PlacesPanel.tsx';
import { VoiceButton, addPhotos } from './PoiDetail.tsx';
import { create } from 'zustand';

/** The place saved a moment ago, shown on a card with things to add, all of them optional. */
export const useJustAdded = create<{ id: string | null }>(() => ({ id: null }));

/** Saves right away, then fills in the address if the network allows. */
export async function addPoi(p: Partial<Poi> & { lat: number; lon: number }, card = true): Promise<Poi> {
  const poi = newPoi(p);
  await save('poi', poi);
  navigator.vibrate?.(60);
  if (card) useJustAdded.setState({ id: poi.id });
  if (!poi.address && navigator.onLine) void reverse(poi).then((a) => a && update('poi', poi.id, (cur) => (cur.address ? null : { ...cur, ...a }))).catch(() => {});
  return poi;
}

export function AddPlaceButton({ compact }: { compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  async function add() {
    if (busy) return;
    setBusy(true);
    try { const f = await freshFix(); await addPoi({ lat: f.lat, lon: f.lon, accuracy: f.acc ?? undefined, source: 'gps', createdAt: Date.now() }); }
    catch (e) {
      toast((e as Error).message, 'error', { label: 'Pick on map', run: () => void pickOnMap('Tap the place to save').then((p) => p && addPoi({ ...p, source: 'map' })).catch(report) });
    } finally { setBusy(false); }
  }
  return <button onClick={() => void add()} aria-busy={busy} className={`plate inline-flex items-center justify-center gap-2 font-extrabold active:brightness-110 ${compact ? 'min-h-12 px-4' : 'min-h-16 px-5 text-lg'}`}><MapPinPlus size={compact ? 20 : 26} />{busy ? 'Finding you' : 'Add place'}</button>;
}

export function JustAdded() {
  const id = useJustAdded((s) => s.id), p = useData((s) => (id ? s.poi[id] : undefined)), { units } = useSettings(), [folder, setFolder] = useState(false);
  if (!id || !p) return null;
  const close = () => useJustAdded.setState({ id: null }), dup = nearbyDuplicate(p);
  return (
    <section aria-label="Place saved" className="rounded-2xl bg-panel p-3 shadow-[0_2px_12px_rgb(0_0_0/.35)]">
      <div className="flex items-start gap-3"><span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-go text-go-ink"><Check strokeWidth={3} /></span>
        <div className="min-w-0 flex-1"><p className="font-bold">Saved: {p.name}</p><p className="num text-sm text-muted">{formatCoords(p)}{p.accuracy !== undefined ? `, ± ${Math.round(p.accuracy)} m` : ''}</p></div>
        <button className="btn btn-go !min-h-10" onClick={close}>Done</button></div>
      {dup && <div className="mt-2 rounded-lg bg-raised p-2 text-sm"><p className="mb-1 px-1">You already have {dup.name}, {formatDistance(haversine(dup, p), units)} from here.</p><div className="flex gap-2"><button className="btn !min-h-10 flex-1 !bg-panel" onClick={() => void mergePois(dup, p).then(() => { close(); toast(`Merged into ${dup.name}`); }).catch(report)}>Merge them</button><button className="btn !min-h-10 flex-1 !bg-panel" onClick={close}>Keep separate</button></div></div>}
      <div className="mt-2 grid grid-cols-3 gap-2 text-sm">
        <button className="btn !px-1" onClick={() => void prompt('Name this place', 'Name', p.name === 'Important Location' ? '' : p.name).then((n) => (n ? patch('poi', p.id, { name: n }) : undefined))}>Rename</button>
        <button className="btn !px-1" aria-pressed={p.favorite} onClick={() => void toggleFavorite(p)}><Star size={17} className={p.favorite ? 'fill-warn text-warn' : ''} /> Favorite</button>
        <button className="btn !px-1" onClick={() => setFolder(true)}>Folder</button>
        <label className="btn !px-1"><Camera size={17} /> Photo<input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => void addPhotos(p.id, e.target.files)} /></label>
        <VoiceButton poiId={p.id} className="btn !px-1" />
        <button className="btn !px-1" onClick={() => { close(); openPoi(p.id); ui({ editPoi: p.id, snap: 2 }); }}>Describe</button>
      </div>
      <button className="mt-1 min-h-10 w-full text-sm font-semibold text-muted" onClick={() => { close(); void remove('poi', [p.id]).then(() => toast('Not saved', 'info', { label: 'Bring it back', run: () => void save('poi', p) })); }}>Undo, do not save</button>
      {folder && <FolderPicker title="Save in folder" onClose={() => setFolder(false)} onPick={(c) => { setFolder(false); void patch('poi', p.id, { categoryIds: c ? [c] : [] }); }} />}
    </section>
  );
}
