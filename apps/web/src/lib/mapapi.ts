import type { LatLon } from '@goto/shared';
import type { Map as GlMap } from 'maplibre-gl';

type Box = [number, number, number, number];
let map: GlMap | null = null;
/** How much of the map the panels cover, so "centre" means the centre of what can be seen. */
let pad = { top: 80, bottom: 80, left: 0, right: 0 };
const moves = new Set<() => void>();
export const mapApi = {
  attach(m: GlMap | null) { map = m; m?.on('moveend', () => moves.forEach((f) => f())); },
  onMove(f: () => void) { moves.add(f); return () => { moves.delete(f); }; },
  setPad(p: Partial<typeof pad>) { pad = { ...pad, ...p }; },
  pad: () => pad,
  center(): LatLon | null { if (!map) return null; const c = map.getCenter(); return { lat: c.lat, lon: c.lng }; },
  zoom: () => map?.getZoom() ?? 0,
  bounds(): Box | null { if (!map) return null; const b = map.getBounds(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; },
  fly(p: LatLon, minZoom = 0, north = false) { map?.easeTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), minZoom), padding: pad, duration: 600, ...(north ? { bearing: 0, pitch: 0 } : {}) }); },
  fit(b: Box, maxZoom = 16) { map?.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: pad.top + 30, bottom: pad.bottom + 30, left: pad.left + 40, right: pad.right + 40 }, maxZoom, duration: 700 }); },
};
