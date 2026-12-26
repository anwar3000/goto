import type { Page } from '@playwright/test';
/** Stand-ins for the public map services, so tests are repeatable and never load other people's servers. */
export async function fakes(page: Page, o: { down?: boolean } = {}) {
  await page.route(/^https:\/\//, async (r) => {
    const u = new URL(r.request().url());
    if (o.down) return r.abort();
    if (u.host === 'tiles.openfreemap.org' && u.pathname.startsWith('/styles/')) return r.fulfill({ json: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': u.pathname.endsWith('dark') ? '#1b2521' : '#dfe8dc' } }] } });
    if (u.host === 'photon.komoot.io') return r.fulfill({ json: { features: [{ geometry: { coordinates: [8.2275, 46.8182] }, properties: { osm_type: 'R', osm_id: 51701, osm_value: 'country', name: 'Switzerland', country: 'Switzerland', type: 'country', extent: [5.95, 47.81, 10.49, 45.81] } }] } });
    if (u.host === 'nominatim.openstreetmap.org') return r.fulfill({ json: { display_name: 'MG Road, Thiruvananthapuram, Kerala, India', address: { city: 'Thiruvananthapuram', state: 'Kerala', country: 'India' } } });
    if (u.host === 'overpass-api.de') return r.fulfill({ json: { elements: [{ type: 'node', id: 1, lat: 8.53, lon: 76.94, tags: { name: 'Hotel One' } }, { type: 'node', id: 2, lat: 8.6, lon: 76.95, tags: { name: 'Hotel Two' } }] } });
    if (u.host === 'routing.openstreetmap.de') {
      const pts = u.pathname.split('/').pop()!.split(';').map((s) => s.split(',').map(Number)), km = (a: number[], b: number[]) => Math.hypot((a[0] - b[0]) * 109970, (a[1] - b[1]) * 111195);
      if (u.pathname.includes('/table/')) { const m = pts.map((a) => pts.map((b) => km(a, b) * 1.3)), s = u.searchParams.get('sources'), rows = s ? [m[+s]] : m; return r.fulfill({ json: { code: 'Ok', distances: rows, durations: rows.map((x) => x.map((d) => d / 15)) } }); }
      const enc = (ps: number[][]) => { let out = '', la = 0, lo = 0; const e = (v: number) => { let n = v < 0 ? ~(v << 1) : v << 1; while (n >= 32) { out += String.fromCharCode((32 | (n & 31)) + 63); n >>= 5; } out += String.fromCharCode(n + 63); }; for (const [x, y] of ps) { const a = Math.round(y * 1e5), b = Math.round(x * 1e5); e(a - la); e(b - lo); la = a; lo = b; } return out; };
      const route = (bend: number, name: string) => { // north first, then east: one real corner per leg
        const g: number[][] = [pts[0]], legs = pts.slice(1).map((b, i) => { const a = pts[i], c = [a[0] + bend, b[1]]; g.push(c, b); return { summary: name, steps: [{ distance: km(a, c), name: 'MG Road', maneuver: { type: 'depart' } }, { distance: km(c, b), name: 'Airport Road', maneuver: { type: 'turn', modifier: 'right' } }, { distance: 0, name: '', maneuver: { type: 'arrive' } }] }; });
        const d = legs.flatMap((l) => l.steps).reduce((s, x) => s + x.distance, 0); return { geometry: enc(g), distance: d, duration: d / 15, legs };
      };
      return r.fulfill({ json: { code: 'Ok', routes: [route(0, 'MG Road, Airport Road'), ...(pts.length === 2 ? [route(0.004, 'NH 66')] : [])] } });
    }
    return r.fulfill({ status: 404, body: '' });
  });
}
