import { create } from 'zustand';
import { isNative } from '../lib/native.ts';
import type { LatLon, Route, Stop, TrackPoint } from '@goto/shared';

export type Section = 'map' | 'places' | 'trips' | 'history' | 'favorites' | 'settings';
export type SortMode = 'nearest' | 'farthest' | 'az' | 'za' | 'manual' | 'road';
export type RefPoint = 'gps' | 'map' | string; // string = a place id
export type MapStyleId = 'auto' | 'osm' | 'satellite' | 'terrain' | 'google' | 'google-sat' | 'google-terrain';
export interface Found extends LatLon { id: string; name: string; address?: string; city?: string; region?: string; country?: string; kind?: string; website?: string; phone?: string; commons?: string; /** from Google: shown on its map only, never stored */ googleId?: string; label?: string; badge?: string; bbox?: [number, number, number, number] }
export interface ShownTrack { id: string; color: string; points: TrackPoint[] }

interface Prefs { theme: 'system' | 'light' | 'dark'; mapStyle: MapStyleId; traffic: boolean; panel: number; panelHidden: boolean; sort: SortMode; ref: RefPoint; expanded: string[]; recordOnDrive: boolean; autoRecord: boolean; autoTold: boolean; welcomed: boolean; saver: 'off' | 'low' | 'on'; useSmallStep: boolean; /** during directions: the clear street map, or whatever map is chosen */ driveMap: 'clear' | 'same' }
const PREFS: Prefs = { theme: 'system', mapStyle: 'auto', traffic: false, panel: 30, panelHidden: false, sort: 'nearest', ref: 'gps', expanded: [], recordOnDrive: true, autoRecord: isNative, autoTold: false, welcomed: false, saver: 'off', useSmallStep: false, driveMap: 'clear' };
const load = (): Prefs => { try { return { ...PREFS, ...JSON.parse(localStorage.getItem('goto.prefs') ?? '{}') }; } catch { return PREFS; } };

interface UiState {
  prefs: Prefs;
  section: Section;
  snap: 0 | 1 | 2;
  poiId: string | null;
  editPoi: string | null;
  tripId: string | null;
  stats: boolean;
  found: Found[]; foundTitle: string; foundSel: string | null;
  /** The map is asking for a location: tapping it answers. */
  pick: { title: string; done: (p: LatLon | null) => void } | null;
  routes: { routes: Route[]; sel: number; to: { name: string; poiId?: string; as?: string } & LatLon; via: (LatLon & { name: string })[]; from?: LatLon; busy?: boolean; ignored?: boolean; path?: Route } | null;
  /** the search field of the folded screen during a drive */
  navSearch: boolean;
  /** the other ways are shown during a drive, only after asking for them */
  altsOpen: boolean;
  tracks: ShownTrack[]; stops: Stop[];
  replay: { trackId: string; t: number; playing: boolean; rate: 1 | 2 | 5 | 10 } | null;
  /** The place looked at while driving. */
  navSel: string | null;
  /** A place shared into GoTo during a drive. */
  shared: Found | null;
  follow: boolean;
  online: boolean;
}
export const useUi = create<UiState>(() => ({
  prefs: load(), section: 'map', snap: 0, poiId: null, editPoi: null, tripId: null, stats: false, found: [], foundTitle: '', foundSel: null, pick: null,
  routes: null, tracks: [], stops: [], replay: null, navSel: null, navSearch: false, altsOpen: false, shared: null, follow: true, online: navigator.onLine,
}));
export const ui = useUi.setState;
export const setPrefs = (p: Partial<Prefs>) => {
  const prefs = { ...useUi.getState().prefs, ...p };
  try { localStorage.setItem('goto.prefs', JSON.stringify(prefs)); } catch { /* private window: lasts for this visit */ }
  ui({ prefs });
};
if (typeof window !== 'undefined') for (const e of ['online', 'offline']) window.addEventListener(e, () => ui({ online: navigator.onLine }));

export const pickOnMap = (title: string) => new Promise<LatLon | null>((res) => {
  const before = useUi.getState();
  ui({ snap: 0, pick: { title, done: (p) => { ui({ pick: null, snap: before.snap }); res(p); } } });
});

// ---- messages and questions ----
export interface Toast { id: number; text: string; tone: 'ok' | 'error' | 'info'; action?: { label: string; run: () => void } }
export interface Ask { title: string; body?: string; confirm: string; danger?: boolean; cancel?: string; input?: { value: string; label: string; type?: string }; done: (v: string | null) => void }
export const useMsg = create<{ toasts: Toast[]; ask: Ask | null }>(() => ({ toasts: [], ask: null }));
let n = 0;
export function toast(text: string, tone: Toast['tone'] = 'ok', action?: Toast['action']) {
  const id = ++n;
  useMsg.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone, action }] }));
  setTimeout(() => dismiss(id), action || tone === 'error' ? 8000 : 3500);
}
export const dismiss = (id: number) => useMsg.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
const ask = (o: Omit<Ask, 'done'>) => new Promise<string | null>((res) => useMsg.setState({ ask: { ...o, done: (v) => { useMsg.setState({ ask: null }); res(v); } } }));
export const confirm = async (title: string, body: string, action: string, danger = true, cancel?: string) => (await ask({ title, body, confirm: action, danger, cancel })) !== null;
export const prompt = (title: string, label: string, value = '', action = 'Save', type?: string) => ask({ title, confirm: action, input: { value, label, type } });
export const report = (e: unknown) => toast(e instanceof Error ? e.message : String(e), 'error');
