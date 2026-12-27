import { useState } from 'react';
import { Camera, Check, MapPin, MapPinPlus, Star } from 'lucide-react';
import { formatCoords, formatDistance, haversine, type Poi } from '@goto/shared';
import { newPoi, patch, remove, save, update, useData, useSettings } from '../store/data.ts';
import { pickOnMap, prompt, report, toast, ui, useUi } from '../store/ui.ts';
import { useNav } from '../store/nav.ts';
import { mapApi } from '../lib/mapapi.ts';
import { freshFix, useLoc } from '../lib/location.ts';
import { reverse } from '../lib/places.ts';
import { mergePois, nearbyDuplicate, openPoi, toggleFavorite } from '../lib/pois.ts';
import { FolderPicker } from './PlacesPanel.tsx';
import { VoiceButton, addPhotos } from './PoiDetail.tsx';
import { saveFromGoogle } from './Search.tsx';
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

/** Saves the pin on the map when there is one, otherwise where the user is. Asks only when the map shows somewhere else. */
export function AddPlaceButton() {
  const [busy, setBusy] = useState(false), [ask, setAsk] = useState(false), driving = useNav((s) => !!s.route), pin = useUi((s) => (driving || s.poiId ? undefined : s.found.find((f) => f.id === s.foundSel)));
  async function live() {
    if (busy) return;
    setAsk(false); setBusy(true);
    try { const f = await freshFix(); await addPoi({ lat: f.lat, lon: f.lon, accuracy: f.acc ?? undefined, source: 'gps', createdAt: Date.now() }); }
    catch (e) { toast((e as Error).message, 'error', { label: 'Pick on map', run: () => void onMap() }); } finally { setBusy(false); }
  }
  const onMap = async () => { setAsk(false); try { const p = await pickOnMap('Tap the place to save'); if (p) await addPoi({ ...p, source: 'map' }); } catch (e) { report(e); } };
  async function add() {
    if (pin) {
      const held = pin.id.startsWith('held:'), have = Object.values(useData.getState().poi).find((p) => haversine(p, pin) < 15);
      if (have) { openPoi(have.id); return toast('This place is already saved.', 'info'); }
      if (pin.googleId) return saveFromGoogle(pin);
      const p = await addPoi({ lat: pin.lat, lon: pin.lon, ...(pin.name === 'Selected spot' ? {} : { name: pin.name }), address: pin.address, city: pin.city, region: pin.region, country: pin.country, website: pin.website, phone: pin.phone, source: held ? 'map' : 'search' });
      ui({ found: held ? [] : useUi.getState().found, foundSel: null, snap: 0 }); return void p;
    }
    const f = useLoc.getState().fix, b = mapApi.bounds(), away = !!f && !!b && !(f.lon > b[0] && f.lon < b[2] && f.lat > b[1] && f.lat < b[3]);
    if (away && !driving && !useUi.getState().follow) return setAsk(!ask);
    await live();
  }
  return (
    <span className="relative inline-block"><button onClick={() => void add().catch(report)} aria-busy={busy} aria-expanded={ask} className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-plate px-3 pt-0.5 text-sm font-bold text-white shadow-[0_1px_4px_rgb(0_0_0/.35)] active:brightness-110"><MapPinPlus size={19} />{busy ? 'Finding you' : pin ? 'Add this pin' : 'Add place'}</button>
      {ask && <span role="group" aria-label="Which place?" className="absolute top-full right-0 z-30 mt-2 flex w-56 flex-col gap-1.5 rounded-xl bg-panel p-2 shadow-xl"><button className="btn w-full" onClick={() => void live()}>My live location</button><button className="btn w-full" onClick={() => void onMap()}>A spot on the map</button></span>}</span>
  );
}

export function JustAdded() {
  const id = useJustAdded((s) => s.id), p = useData((s) => (id ? s.poi[id] : undefined)), { units } = useSettings(), [folder, setFolder] = useState(false);
  if (!id || !p) return null;
  const close = () => useJustAdded.setState({ id: null }), dup = nearbyDuplicate(p);
  return (
    <section aria-label="Place saved" className="rounded-2xl bg-panel p-3 shadow-[0_2px_12px_rgb(0_0_0/.35)]">
      <div className="flex items-start gap-3"><span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-go text-go-ink"><Check strokeWidth={3} /></span>
        <div className="min-w-0 flex-1"><p className="font-bold">Saved: {p.name}</p><p className="num text-sm text-muted">{formatCoords(p)}{p.source === 'gps' ? `, live location${p.accuracy !== undefined ? ` ± ${Math.round(p.accuracy)} m` : ''}` : ', pin on the map'}</p></div>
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
      <button className="btn mt-2 w-full text-sm" onClick={() => void pickOnMap('Tap the right spot').then(async (at) => { if (!at) return; await update('poi', p.id, (cur) => ({ ...cur, ...at, accuracy: undefined, address: undefined, city: undefined, region: undefined, country: undefined, source: 'map' })); toast('Pin moved'); if (navigator.onLine) { const a = await reverse(at).catch(() => null); if (a) await patch('poi', p.id, a); } }).catch(report)}><MapPin size={17} /> Move the pin on the map</button>
      {folder && <FolderPicker title="Save in folder" onClose={() => setFolder(false)} onPick={(c) => { setFolder(false); void patch('poi', p.id, { categoryIds: c ? [c] : [] }); }} />}
    </section>
  );
}
