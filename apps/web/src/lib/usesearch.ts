import { useEffect, useState } from 'react';
import { parseLocation, type LatLon } from '@goto/shared';
import type { Found } from '../store/ui.ts';
import { geocode, understand } from './places.ts';

/** Searches as you type: a place name, an address, coordinates or a pasted map link. */
export function useMapSearch(q: string, on: boolean, from: () => LatLon | null): { results: Found[]; state: 'idle' | 'busy' | 'none' | 'error'; error: string } {
  const [r, setR] = useState<{ results: Found[]; state: 'idle' | 'busy' | 'none' | 'error'; error: string }>({ results: [], state: 'idle', error: '' }), text = q.trim();
  useEffect(() => {
    const p = parseLocation(text), named = p.kind === 'query';
    if (!on || !text || (named && text.length < 3)) { setR({ results: [], state: 'idle', error: '' }); return; }
    const ab = new AbortController(); setR({ results: [], state: 'busy', error: '' });
    const find = async (): Promise<Found[]> => {
      if (named) return geocode(text, from(), ab.signal);
      const l = await understand(text);
      if (l.kind === 'coords') return [{ id: `at:${l.lat},${l.lon}`, lat: l.lat, lon: l.lon, name: l.name ?? 'Selected spot', address: `${l.lat.toFixed(6)}, ${l.lon.toFixed(6)}` }];
      return l.kind === 'query' ? geocode(l.query, from(), ab.signal) : [];
    };
    const t = setTimeout(() => find().then((results) => { if (!ab.signal.aborted) setR({ results, state: results.length ? 'idle' : 'none', error: '' }); }).catch((e) => { if (!ab.signal.aborted) setR({ results: [], state: 'error', error: (e as Error).message }); }), 450);
    return () => { clearTimeout(t); ab.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, on]);
  return r;
}
