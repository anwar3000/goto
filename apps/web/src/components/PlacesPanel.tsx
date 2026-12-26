import { createContext, useContext, useMemo, useState } from 'react';
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDraggable, useDroppable, pointerWithin, rectIntersection, useSensor, useSensors, type CollisionDetection, type DragEndEvent } from '@dnd-kit/core';
import { ArrowUpDown, ChevronDown, ChevronRight, Eye, EyeOff, FolderPlus, GripVertical, ListChecks, MoreVertical, Star, Trash2, FolderInput, X, Download, Upload } from 'lucide-react';
import { formatDistance, haversine, type Category, type Poi } from '@goto/shared';
import { patch, save, saveMany, useData, useSettings, type Change } from '../store/data.ts';
import { confirm, prompt, report, setPrefs, toast, ui, useUi, type SortMode } from '../store/ui.ts';
import { UNCAT, childrenOf, deletePois, descendants, inFolder, lookOf, matches, openPoi, sortPois, toggleFavorite, useDistances, useReference, type Distances } from '../lib/pois.ts';
import { exportPlaces, folderPath, type Format } from '../lib/files.ts';
import { Badge, COLORS, ICONS } from './Icons.tsx';
import { Empty, Modal } from './Dialogs.tsx';
import { useMapSearch } from '../lib/usesearch.ts';
import { mapApi } from '../lib/mapapi.ts';
import { openFound } from './Search.tsx';
import { ImportDialog } from './ImportDialog.tsx';

const SORTS: [SortMode, string][] = [['nearest', 'Nearest first'], ['farthest', 'Farthest first'], ['road', 'Nearest by road'], ['az', 'Name, A to Z'], ['za', 'Name, Z to A'], ['manual', 'My own order']];
interface Ctx { dist: Distances; selecting: boolean; picked: Set<string>; toggle: (id: string) => void; edit: (c: Category) => void; q: string; byFolder: (id: string) => Poi[] }
/** Drop on what the finger is over; the thin gaps between folders win over the folder itself. */
const under: CollisionDetection = (a) => { const hit = a.pointerCoordinates ? pointerWithin(a) : rectIntersection(a); return hit.sort((x, y) => Number(String(y.id).startsWith('gap:')) - Number(String(x.id).startsWith('gap:'))); };
const C = createContext<Ctx>(null!);

export function PoiRow({ p, depth = 0, folder }: { p: Poi; depth?: number; folder?: string }) {
  const { dist, selecting, picked, toggle } = useContext(C), cats = useData((s) => s.category), on = useUi((s) => s.poiId === p.id), sort = useUi((s) => s.prefs.sort), { units } = useSettings();
  const drag = useDraggable({ id: `poi:${p.id}:${folder ?? ''}`, data: { poi: p, folder } }), drop = useDroppable({ id: `at:${p.id}:${folder ?? ''}`, data: { before: p, folder }, disabled: sort !== 'manual' });
  const d = dist[p.id], look = lookOf(p, cats);
  return (
    <div ref={(n) => { drag.setNodeRef(n); drop.setNodeRef(n); }} className={`flex items-center ${on ? 'bg-sel' : ''} ${drag.isDragging ? 'opacity-40' : ''} ${drop.isOver ? 'border-t-2 border-go' : ''}`} style={{ paddingLeft: depth * 14 }}>
      <button className="row min-w-0 flex-1" onClick={() => (selecting ? toggle(p.id) : openPoi(p.id))} aria-pressed={selecting ? picked.has(p.id) : undefined}>
        {selecting ? <span className={`flex size-6 shrink-0 items-center justify-center rounded border-2 ${picked.has(p.id) ? 'border-go bg-go text-go-ink' : 'border-muted'}`}>{picked.has(p.id) && '✓'}</span> : <Badge {...look} />}
        <span className="min-w-0 flex-1 pt-0.5"><span className="block truncate font-semibold">{p.name}</span>
          <span className="num block truncate text-sm text-muted">{d?.m != null ? `${formatDistance(d.m, units)}${sort === 'road' ? (d.road ? ' by road' : ' straight line') : ''}` : p.city ?? ''}</span></span>
        {p.favorite && <Star size={16} className="shrink-0 fill-warn text-warn" aria-label="Favorite" />}
      </button>
      {!selecting && <button {...drag.listeners} {...drag.attributes} className="flex h-11 w-7 shrink-0 touch-none items-center justify-center text-muted" aria-label={`Move ${p.name}`}><GripVertical size={16} /></button>}
    </div>
  );
}

function FolderRow({ c, depth }: { c: Category; depth: number }) {
  const { edit, byFolder, q } = useContext(C), cats = useData((s) => s.category), expanded = useUi((s) => s.prefs.expanded);
  const open = !!q || expanded.includes(c.id), kids = childrenOf(cats, c.id), pois = byFolder(c.id);
  const total = useData((s) => { const ids = new Set(descendants(s.category, c.id)); return Object.values(s.poi).filter((p) => p.categoryIds.some((i) => ids.has(i))).length; });
  const drag = useDraggable({ id: `cat:${c.id}`, data: { cat: c } }), into = useDroppable({ id: `into:${c.id}`, data: { into: c.id } }), gap = useDroppable({ id: `gap:${c.id}`, data: { beforeCat: c } });
  if (q && !pois.length && !kids.some((k) => descendants(cats, k.id).some((i) => byFolder(i).length))) return null;
  return (
    <div role="treeitem" aria-expanded={open} aria-label={c.name} className={drag.isDragging ? 'opacity-40' : ''}>
      <div ref={gap.setNodeRef} className={`h-1 ${gap.isOver ? 'bg-go' : ''}`} />
      <div ref={(n) => { into.setNodeRef(n); drag.setNodeRef(n); }} className={`flex items-center ${into.isOver ? 'bg-sel outline-2 -outline-offset-2 outline-go' : ''}`} style={{ paddingLeft: depth * 14 }}>
        <button className="row min-w-0 flex-1 pl-1" onClick={() => setPrefs({ expanded: open ? expanded.filter((x) => x !== c.id) : [...expanded, c.id] })}>
          {open ? <ChevronDown size={16} className="-mr-1 shrink-0 text-muted" /> : <ChevronRight size={16} className="-mr-1 shrink-0 text-muted" />}
          <Badge icon={c.icon ?? 'folder'} color={c.color} size={24} /><span className={`line-clamp-2 min-w-0 flex-1 pt-0.5 leading-tight font-bold ${c.hidden ? 'text-muted' : ''}`}>{c.name}</span>{c.hidden && <EyeOff size={14} className="shrink-0 text-muted @[260px]:hidden" aria-label="Hidden from the map" />}<span className="num text-sm text-muted">{total}</span>
        </button>
        <button className="hidden h-11 w-8 shrink-0 items-center justify-center text-muted @[260px]:flex" aria-label={c.hidden ? `Show ${c.name} on the map` : `Hide ${c.name} from the map`} onClick={() => void patch('category', c.id, { hidden: !c.hidden })}>{c.hidden ? <EyeOff size={17} /> : <Eye size={17} />}</button>
        <button {...drag.listeners} {...drag.attributes} className="flex h-11 w-7 shrink-0 touch-none items-center justify-center text-muted" aria-label={`Edit or move folder ${c.name}`} onClick={() => edit(c)}><MoreVertical size={17} /></button>
      </div>
      {open && <div role="group">{kids.map((k) => <FolderRow key={k.id} c={k} depth={depth + 1} />)}{pois.map((p) => <PoiRow key={p.id} p={p} depth={depth + 1} folder={c.id} />)}{!kids.length && !pois.length && <p className="py-2 text-sm text-muted" style={{ paddingLeft: depth * 14 + 44 }}>Empty. Drag a place here.</p>}</div>}
    </div>
  );
}

export async function newFolder(parentId: string | null = null): Promise<string | null> {
  const name = await prompt(parentId ? 'New folder inside' : 'New folder', 'Name', '', 'Create folder');
  if (!name) return null;
  const sib = childrenOf(useData.getState().category, parentId), c: Category = { id: crypto.randomUUID(), name, parentId, order: (sib.at(-1)?.order ?? 0) + 1, icon: 'folder', color: COLORS[Object.keys(useData.getState().category).length % COLORS.length] };
  await save('category', c);
  setPrefs({ expanded: [...useUi.getState().prefs.expanded, ...(parentId ? [parentId] : []), c.id] });
  return c.id;
}

export function FolderPicker({ title, onPick, onClose, exclude = [] }: { title: string; onPick: (id: string | null) => void; onClose: () => void; exclude?: string[] }) {
  const cats = useData((s) => s.category), list = Object.values(cats).filter((c) => !exclude.includes(c.id)).map((c) => ({ c, path: folderPath(c.id, cats) })).sort((a, b) => a.path.localeCompare(b.path));
  return (
    <Modal title={title} onClose={onClose}>
      <button className="row" onClick={() => void newFolder().then((id) => id && onPick(id))}><FolderPlus size={22} /><span className="font-semibold">New folder</span></button>
      {list.map(({ c, path }) => <button key={c.id} className="row" onClick={() => onPick(c.id)}><Badge icon={c.icon ?? 'folder'} color={c.color} size={24} /><span className="truncate">{path}</span></button>)}
      <button className="row text-muted" onClick={() => onPick(null)}>No folder (Uncategorized)</button>
    </Modal>
  );
}

function FolderEditor({ c, close }: { c: Category; close: () => void }) {
  const cats = useData((s) => s.category), [name, setName] = useState(c.name), [icon, setIcon] = useState(c.icon ?? 'folder'), [color, setColor] = useState(c.color ?? COLORS[0]), [pick, setPick] = useState<'merge' | 'move' | null>(null);
  const family = descendants(cats, c.id);
  async function del() {
    const s = useData.getState(), hit = Object.values(s.poi).filter((p) => p.categoryIds.some((i) => family.includes(i)));
    if (!(await confirm(`Delete folder “${c.name}”?`, `${family.length > 1 ? `Its ${family.length - 1} subfolders go too. ` : ''}${hit.length ? `The ${hit.length} places inside are kept; any that are in no other folder move to Uncategorized.` : 'It has no places in it.'}`, 'Delete folder'))) return;
    await saveMany([...family.map((id): Change => ({ type: 'category', id, deleted: true })), ...hit.map((p): Change => ({ type: 'poi', data: { ...p, categoryIds: p.categoryIds.filter((i) => !family.includes(i)) } }))]);
    toast(`Deleted ${c.name}`); close();
  }
  async function merge(id: string | null) {
    setPick(null); if (!id) return;
    const s = useData.getState();
    if (!(await confirm(`Merge into “${s.category[id].name}”?`, `Everything in “${c.name}” moves there and “${c.name}” is removed.`, 'Merge folders', false))) return;
    await saveMany([...Object.values(s.poi).filter((p) => p.categoryIds.includes(c.id)).map((p): Change => ({ type: 'poi', data: { ...p, categoryIds: [...new Set(p.categoryIds.map((i) => (i === c.id ? id : i)))] } })), ...childrenOf(s.category, c.id).map((k): Change => ({ type: 'category', data: { ...k, parentId: id } })), { type: 'category', id: c.id, deleted: true }]);
    toast('Folders merged'); close();
  }
  if (pick) return <FolderPicker title={pick === 'merge' ? 'Merge into which folder?' : 'Move into which folder?'} exclude={family} onClose={() => setPick(null)} onPick={(id) => { if (pick === 'merge') void merge(id); else { setPick(null); void patch('category', c.id, { parentId: id }).then(close); } }} />;
  return (
    <Modal title="Edit folder" onClose={close}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) void save('category', { ...cats[c.id], name: name.trim(), icon, color }).then(close); }}>
        <label className="mb-3 block"><span className="label">Name</span><input className="field" value={name} onChange={(e) => setName(e.target.value)} required /></label>
        <LookPicker icon={icon} color={color} setIcon={setIcon} setColor={setColor} />
        <button className="btn btn-go mt-3 w-full">Save folder</button>
      </form>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button className="btn" onClick={() => void newFolder(c.id).then((x) => x && close())}>Add subfolder</button><button className="btn" onClick={() => setPick('move')}>Move</button>
        <button className="btn" onClick={() => setPick('merge')}>Merge</button><button className="btn" onClick={() => void patch('category', c.id, { hidden: !cats[c.id].hidden })}>{cats[c.id]?.hidden ? 'Show on map' : 'Hide from map'}</button><button className="btn col-span-2 text-rec" onClick={() => void del()}>Delete</button>
      </div>
    </Modal>
  );
}
export function LookPicker({ icon, color, setIcon, setColor }: { icon: string; color: string; setIcon: (s: string) => void; setColor: (s: string) => void }) {
  return (<>
    <span className="label">Icon</span><div className="mb-3 flex flex-wrap gap-1">{Object.entries(ICONS).map(([k, I]) => <button type="button" key={k} aria-label={k} aria-pressed={icon === k} onClick={() => setIcon(k)} className={`flex size-10 items-center justify-center rounded-lg ${icon === k ? 'text-white' : 'bg-raised'}`} style={icon === k ? { background: color } : undefined}><I size={20} /></button>)}</div>
    <span className="label">Color</span><div className="flex flex-wrap gap-1">{COLORS.map((c) => <button type="button" key={c} aria-label={`Color ${c}`} aria-pressed={color === c} onClick={() => setColor(c)} className="size-10 rounded-lg border-4" style={{ background: c, borderColor: color === c ? 'var(--ink)' : 'transparent' }} />)}</div>
  </>);
}

export function PlacesPanel({ favorites = false }: { favorites?: boolean }) {
  const poi = useData((s) => s.poi), cats = useData((s) => s.category), prefs = useUi((s) => s.prefs), ref = useReference();
  const [q, setQ] = useState(''), [selecting, setSelecting] = useState(false), [picked, setPicked] = useState(new Set<string>()), [editing, setEditing] = useState<Category | null>(null), [dialog, setDialog] = useState<'move' | 'sort' | 'import' | 'export' | null>(null), [dragging, setDragging] = useState<string | null>(null);
  const all = useMemo(() => Object.values(poi), [poi]), list = useMemo(() => all.filter((p) => (!favorites || p.favorite) && matches(p, q)), [all, favorites, q]);
  const dist = useDistances(list), sorted = useMemo(() => sortPois(list, dist, prefs.sort), [list, dist, prefs.sort]);
  const byFolder = (id: string) => sorted.filter((p) => inFolder(p, id, cats));
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }), useSensor(KeyboardSensor));
  const uncat = byFolder(UNCAT), stopSelecting = () => { setSelecting(false); setPicked(new Set()); };

  async function drop({ active, over }: DragEndEvent) {
    setDragging(null);
    const a = active.data.current as { poi?: Poi; folder?: string; cat?: Category }, o = over?.data.current as { into?: string; beforeCat?: Category; before?: Poi; folder?: string } | undefined;
    if (!o) return;
    if (a.poi) {
      const p = useData.getState().poi[a.poi.id];
      if (o.before) { // my own order: slot in ahead of the place it was dropped on
        const sib = (a.folder ? byFolder(a.folder) : sorted).filter((x) => x.id !== p.id), i = sib.findIndex((x) => x.id === o.before!.id);
        if (i >= 0) { sib.splice(i, 0, p); await saveMany(sib.map((x, n): Change => ({ type: 'poi', data: { ...x, order: n + 1 } }))); }
        return;
      }
      const to = o.into ?? o.beforeCat?.id; if (!to || to === a.folder) return;
      const rest = p.categoryIds.filter((i) => i !== a.folder);
      await save('poi', { ...p, categoryIds: to === UNCAT ? [] : [...new Set([to, ...rest])] });
      toast(to === UNCAT ? `${p.name} is now in no folder` : `Moved to ${cats[to].name}`, 'ok', { label: 'Undo', run: () => void save('poi', p) });
    } else if (a.cat) {
      const c = a.cat, family = descendants(cats, c.id);
      if (o.into && o.into !== UNCAT && !family.includes(o.into)) await patch('category', c.id, { parentId: o.into, order: (childrenOf(cats, o.into).at(-1)?.order ?? 0) + 1 });
      if (o.beforeCat && !family.includes(o.beforeCat.id)) {
        const sib = childrenOf(cats, o.beforeCat.parentId).filter((x) => x.id !== c.id); sib.splice(sib.findIndex((x) => x.id === o.beforeCat!.id), 0, { ...c, parentId: o.beforeCat.parentId });
        await saveMany(sib.map((x, n): Change => ({ type: 'category', data: { ...x, order: n + 1 } })));
      }
    }
  }
  async function moveTo(id: string | null) {
    setDialog(null);
    await saveMany([...picked].map((i) => poi[i]).filter(Boolean).map((p): Change => ({ type: 'poi', data: { ...p, categoryIds: id ? [id] : [] } })));
    toast(`Moved ${picked.size} ${picked.size === 1 ? 'place' : 'places'}`); stopSelecting();
  }
  const chosen = picked.size ? [...picked].map((i) => poi[i]).filter(Boolean) : sorted;
  return (
    <C.Provider value={{ dist, selecting, picked, q, byFolder, edit: setEditing, toggle: (id) => setPicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; }) }}>
      <DndContext sensors={sensors} collisionDetection={under} onDragStart={(e) => setDragging(e.active.data.current?.poi?.name ?? e.active.data.current?.cat?.name)} onDragCancel={() => setDragging(null)} onDragEnd={(e) => void drop(e).catch(report)}>
        <div className="sticky top-0 z-10 border-b border-line bg-panel px-2 pt-1 pb-2">
          <input data-search="panel" className="field" type="search" placeholder={favorites ? 'Find a favorite' : 'Search places'} aria-label={favorites ? 'Find a favorite' : 'Search my places and the map'} value={q} onChange={(e) => setQ(e.target.value)} />
          {selecting ? (
            <div className="mt-1 flex items-center"><span className="num flex-1 pl-2 font-semibold">{picked.size} selected</span>
              <button className="icon-btn" aria-label="Move selected" disabled={!picked.size} onClick={() => setDialog('move')}><FolderInput size={20} /></button><button className="icon-btn text-rec" aria-label="Delete selected" disabled={!picked.size} onClick={() => void deletePois([...picked]).then((ok) => ok && stopSelecting())}><Trash2 size={20} /></button>
              <button className="icon-btn" aria-label="Stop selecting" onClick={stopSelecting}><X size={20} /></button></div>
          ) : (
            <div className="mt-1 flex flex-wrap items-center justify-between">
              <button className="flex min-h-10 min-w-36 flex-1 items-center gap-1.5 px-1 text-left text-sm font-semibold" onClick={() => setDialog('sort')}><ArrowUpDown size={16} className="shrink-0" /><span className="truncate pt-0.5">{SORTS.find((s) => s[0] === prefs.sort)![1]}</span></button>
              <div className="flex flex-wrap"><button className="icon-btn !w-9" aria-label="Select several" onClick={() => setSelecting(true)}><ListChecks size={19} /></button>
              {!favorites && <><button className="icon-btn !w-9" aria-label="New folder" onClick={() => void newFolder()}><FolderPlus size={19} /></button><button className="icon-btn !w-9" aria-label="Import places" onClick={() => setDialog('import')}><Upload size={19} /></button></>}
              <button className="icon-btn !w-9" aria-label="Export places" onClick={() => setDialog('export')}><Download size={19} /></button></div>
            </div>
          )}
        </div>
        {favorites ? (sorted.length ? sorted.map((p) => <PoiRow key={p.id} p={p} />) : <Empty title={q ? 'No favorite matches that' : 'No favorites yet'}>Open a place and tap the star to keep it here.</Empty>) : (
          <div role="tree" aria-label="Places" className="pb-4">
            {q && !sorted.length && <p className="px-3 py-3 text-sm text-muted">None of your saved places match.</p>}
            {childrenOf(cats, null).map((c) => <FolderRow key={c.id} c={c} depth={0} />)}
            {(!q || uncat.length > 0) && <Uncategorized pois={uncat} />}
            {q && <OnTheMap q={q} />}
          </div>
        )}
        <DragOverlay dropAnimation={null}>{dragging && <div className="w-max rounded-lg bg-ink px-3 py-2 font-semibold text-panel shadow-lg">{dragging}</div>}</DragOverlay>
      </DndContext>
      {editing && <FolderEditor c={editing} close={() => setEditing(null)} />}
      {dialog === 'move' && <FolderPicker title="Move to folder" onPick={(id) => void moveTo(id)} onClose={() => setDialog(null)} />}
      {dialog === 'import' && <ImportDialog close={() => setDialog(null)} />}
      {dialog === 'export' && <Modal title={`Export ${chosen.length} ${chosen.length === 1 ? 'place' : 'places'}`} onClose={() => setDialog(null)}><div className="grid grid-cols-2 gap-2">{(['gpx', 'kml', 'csv', 'geojson'] as Format[]).map((f) => <button key={f} className="btn" onClick={() => { setDialog(null); void exportPlaces(chosen, f, favorites ? 'GoTo favorites' : 'GoTo places').catch(report); }}>{f === 'geojson' ? 'GeoJSON' : f.toUpperCase()}</button>)}</div></Modal>}
      {dialog === 'sort' && (
        <Modal title="Sort places" onClose={() => setDialog(null)}>
          <div role="radiogroup" aria-label="Order">{SORTS.map(([id, l]) => <button key={id} role="radio" aria-checked={prefs.sort === id} className={`row rounded-lg ${prefs.sort === id ? 'bg-sel font-bold' : ''}`} onClick={() => setPrefs({ sort: id })}>{l}</button>)}</div>
          <span className="label mt-4">Measure distance from</span>
          <select className="field" aria-label="Measure distance from" value={prefs.ref} onChange={(e) => setPrefs({ ref: e.target.value })}><option value="gps">My location</option><option value="map">Centre of the map</option>{all.filter((p) => p.favorite || p.id === prefs.ref).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          {!ref && <p className="mt-2 text-sm text-warn">No position yet, so distances are blank and names decide the order.</p>}
          <button className="btn btn-go mt-4 w-full" onClick={() => setDialog(null)}>Done</button>
        </Modal>
      )}
    </C.Provider>
  );
}
/** The same search, beyond what is saved. */
function OnTheMap({ q }: { q: string }) {
  const { results, state, error } = useMapSearch(q, true, mapApi.center), ref = useReference(), { units } = useSettings();
  if (state === 'idle' && !results.length) return null;
  return <section aria-label="On the map" className="mt-2 border-t border-line"><h3 className="px-3 pt-3 pb-1 text-sm">On the map</h3>
    {state === 'busy' && <p className="px-3 py-2 text-sm text-muted">Searching</p>}{state === 'none' && <p className="px-3 py-2 text-sm text-muted">Nothing found. Check the spelling, or paste a map link.</p>}{state === 'error' && <p className="px-3 py-2 text-sm text-rec">{error}</p>}
    {results.map((r) => <button key={r.id} className="row border-b border-line py-1.5" onClick={() => openFound(results, q.trim(), r)}><Badge icon={r.kind && ICONS[r.kind] ? r.kind : 'pin'} color="#1D5FA8" size={26} /><span className="min-w-0 flex-1"><span className="line-clamp-2 leading-tight font-semibold">{r.name}</span><span className="line-clamp-2 text-xs text-muted">{r.address}</span></span>{ref && <span className="num shrink-0 text-xs text-muted">{formatDistance(haversine(ref, r), units)}</span>}</button>)}</section>;
}
function Uncategorized({ pois }: { pois: Poi[] }) {
  const d = useDroppable({ id: `into:${UNCAT}`, data: { into: UNCAT } }), open = useUi((s) => !s.prefs.expanded.includes('-uncat')), exp = useUi((s) => s.prefs.expanded);
  return <div role="treeitem" aria-expanded={open} aria-label="Uncategorized" className="mt-1"><div ref={d.setNodeRef} className={d.isOver ? 'bg-sel outline-2 -outline-offset-2 outline-go' : ''}><button className="row pl-1" onClick={() => setPrefs({ expanded: open ? [...exp, '-uncat'] : exp.filter((x) => x !== '-uncat') })}>{open ? <ChevronDown size={18} className="text-muted" /> : <ChevronRight size={18} className="text-muted" />}<span className="flex-1 pt-0.5 font-bold">Uncategorized</span><span className="num pr-3 text-sm text-muted">{pois.length}</span></button></div>{open && pois.map((p) => <PoiRow key={p.id} p={p} depth={1} />)}</div>;
}

/** The nearest favorites, one tap away, on the folded map. */
export function QuickFavorites() {
  const poi = useData((s) => s.poi), favs = useMemo(() => Object.values(poi).filter((p) => p.favorite), [poi]), dist = useDistances(favs), cats = useData((s) => s.category), { units } = useSettings();
  const list = sortPois(favs, dist, 'nearest').slice(0, 12);
  if (!list.length) return <p className="px-4 pb-3 text-sm text-muted">Star a place and it appears here, nearest first.</p>;
  return <div className="flex gap-2 overflow-x-auto px-3 pb-3 [scrollbar-width:none]">{list.map((p) => <button key={p.id} className="chip !rounded-lg !px-2" onClick={() => openPoi(p.id)}><Badge {...lookOf(p, cats)} size={24} /><span className="max-w-32 truncate">{p.shortName || p.name}</span>{dist[p.id]?.m != null && <span className="num font-normal text-muted">{formatDistance(dist[p.id].m!, units)}</span>}</button>)}</div>;
}
export { toggleFavorite, ui };
