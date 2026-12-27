import type { Page } from '@playwright/test';
/** Stand-ins for the public map services, so tests are repeatable and never load other people's servers. */
export async function fakes(page: Page, o: { down?: boolean } = {}) {
  await page.addInitScript(() => { if (!localStorage.getItem('goto.prefs')) localStorage.setItem('goto.prefs', '{"welcomed":true}'); });
  await page.route(/^https:\/\//, async (r) => {
    const u = new URL(r.request().url());
    if (o.down) return r.abort();
    if (u.host === 'tiles.openfreemap.org' && u.pathname.startsWith('/styles/')) return r.fulfill({ json: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': u.pathname.endsWith('dark') ? '#1b2521' : '#dfe8dc' } }] } });
    if (u.host === 'commons.wikimedia.org') { // the name search is often overloaded, so here it always is
      if (u.searchParams.get('generator') === 'search') return r.fulfill({ json: { error: { info: 'Search is currently too busy.' } } });
      return r.fulfill({ json: { query: { pages: ['Temple gate', 'Pond'].map((t, i) => ({ title: `File:${t}.jpg`, index: i, imageinfo: [{ mime: 'image/jpeg', thumburl: `https://thumb.wikimedia.org/${i}.png`, descriptionurl: 'https://commons.wikimedia.org/wiki/File:X.jpg', extmetadata: { Artist: { value: '<a href="x">Ebin <b>Sam</b></a><img src=x onerror="window.__bad=1">' }, LicenseShortName: { value: 'CC BY 2.0' } } }] })) } } });
    }
    if (u.host === 'places.googleapis.com') { // answers only what was asked for, so a wrong field mask shows up
      const mask = r.request().headers()['x-goog-fieldmask'];
      if (u.pathname.endsWith(':searchText')) return r.fulfill({ json: mask === 'places.id' ? { places: [{ id: 'P1' }] } : {} });
      if (u.pathname.endsWith(':searchNearby')) { const b = JSON.parse(r.request().postData()!), all: any[] = [['P1', 'Goec Charging Station', 8.53, 1, 1], ['P2', 'chargeMOD Station', 8.527, 0, 2]].map(([id, text, latitude, availableCount, count]) => ({ id, displayName: { text }, location: { latitude, longitude: 76.9366 }, rating: 4.6, businessStatus: 'OPERATIONAL', currentOpeningHours: { openNow: true }, evChargeOptions: { connectorCount: count, connectorAggregation: [{ type: 'EV_CONNECTOR_TYPE_CCS_COMBO_2', maxChargeRateKw: 30, count, availableCount }] } })); return r.fulfill({ json: b.includedTypes[0] === 'electric_vehicle_charging_station' && mask.includes('places.evChargeOptions') ? { places: all } : {} }); }
      if (u.pathname.endsWith('/P1') && mask.includes('evChargeOptions')) return r.fulfill({ json: { rating: 5, userRatingCount: 3, primaryTypeDisplayName: { text: 'Electric vehicle charging station' }, businessStatus: 'OPERATIONAL', currentOpeningHours: { openNow: true, weekdayDescriptions: ['Monday: Open 24 hours'] }, nationalPhoneNumber: '080 1234', googleMapsUri: 'https://maps.google.com/x', evChargeOptions: { connectorAggregation: [{ type: 'EV_CONNECTOR_TYPE_CCS_COMBO_2', maxChargeRateKw: 30, count: 1, availableCount: 1, availabilityLastUpdateTime: new Date(Date.now() - 120000).toISOString() }] }, reviews: [{ rating: 5, relativePublishTimeDescription: 'a week ago', text: { text: 'Fast.' }, authorAttribution: { displayName: 'Asha' }, googleMapsUri: 'https://maps.google.com/r' }] } });
      if (u.pathname.endsWith('/P1')) return r.fulfill({ json: mask === 'photos' ? { photos: [{ name: 'places/P1/photos/a', googleMapsUri: 'https://maps.google.com/x', authorAttributions: [{ displayName: 'Asha' }] }] } : {} });
      return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><rect width="64" height="48" fill="#6a9"/></svg>' });
    }
    if (u.host === 'thumb.wikimedia.org') return r.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="427"><rect width="640" height="427" fill="${u.pathname.includes('0') ? '#b98a4e' : '#4e8bb9'}"/><path d="M120 427V200L320 80l200 120v227z" fill="#fff8"/></svg>` });
    if (u.host === 'photon.komoot.io' && u.searchParams.get('q')!.startsWith('Temple')) return r.fulfill({ json: { features: [['Attukal Temple', 8.4703, 76.9556], ['Temple Junction', 8.5312, 76.9367]].map(([name, lat, lon], i) => ({ geometry: { coordinates: [lon, lat] }, properties: { osm_type: 'N', osm_id: 900 + i, osm_value: 'attraction', name, city: 'Thiruvananthapuram', country: 'India' } })) } });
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

/** A routing service with three roads: quick lanes, a slower highway and a quick toll road. The lorry profile leaves the lanes out. */
export async function fakeValhalla(page: Page) {
  const R = { lanes: [0, 600, 9, 'Temple Lane', false], highway: [0.012, 780, 12, 'NH 66', false], toll: [-0.012, 540, 11, 'Toll Bypass', true] } as const, asked: any[] = []; let last: (keyof typeof R)[] = [];
  const enc = (ps: number[][]) => { let out = '', la = 0, lo = 0; const e = (v: number) => { let n = v < 0 ? ~(v << 1) : v << 1; while (n >= 32) { out += String.fromCharCode((32 | (n & 31)) + 63); n >>= 5; } out += String.fromCharCode(n + 63); }; for (const [a, b] of ps) { const x = Math.round(a * 1e6), y = Math.round(b * 1e6); e(x - la); e(y - lo); la = x; lo = y; } return out; };
  const shapes = new Map<string, keyof typeof R>();
  await page.route(/valhalla1\.openstreetmap\.de/, async (r) => {
    const q = JSON.parse(r.request().postData()!), u = new URL(r.request().url());
    if (u.pathname === '/trace_attributes') { const k = shapes.get(q.encoded_polyline)!; if (!k) return r.fulfill({ status: 400, json: {} }); const km = R[k][2]; return r.fulfill({ json: { edges: k === 'lanes' ? [{ length: km * 0.4, road_class: 'secondary' }, { length: km * 0.6, road_class: 'residential' }] : [{ length: km * 0.95, road_class: 'trunk', toll: k === 'toll' }, { length: km * 0.05, road_class: 'residential' }] } }); }
    asked.push(q);
    const free = (q.costing_options?.[q.costing]?.use_tolls ?? 0.5) === 0, keys = (q.costing === 'truck' ? ['toll', 'highway'] : ['toll', 'lanes', 'highway']).filter((k) => !free || k !== 'toll').slice(0, 1 + (q.alternates ?? 0)) as (keyof typeof R)[]; last = keys;
    const trip = (k: keyof typeof R) => { const [bend, time, length, road, has_toll] = R[k], a = q.locations[0], b = q.locations.at(-1), pts = [[a.lat, a.lon], [(a.lat + b.lat) / 2, (a.lon + b.lon) / 2 + bend], [b.lat, b.lon]], shape = enc(pts); shapes.set(shape, k); return { trip: { summary: { time, length, has_toll }, legs: [{ shape, maneuvers: [{ type: 1, instruction: `Drive on ${road}.`, street_names: [road], begin_shape_index: 0 }, { type: 10, instruction: 'Turn right.', begin_shape_index: 1, street_names: [road] }, { type: 4, instruction: 'You have arrived.', begin_shape_index: 2 }] }] } }; };
    return r.fulfill({ json: { ...trip(last[0]), alternates: last.slice(1).map(trip) } });
  });
  return asked;
}
