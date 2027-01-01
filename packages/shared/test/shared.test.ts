import { describe, expect, it } from 'vitest';
import * as S from '../src/index.ts';
import type { Track, TrackPoint, Poi, Stop } from '../src/index.ts';

const loc = (s: string) => S.parseLocation(s);
const near = (r: S.ParsedLocation, lat: number, lon: number) => {
  expect(r.kind).toBe('coords');
  if (r.kind === 'coords') { expect(r.lat).toBeCloseTo(lat, 4); expect(r.lon).toBeCloseTo(lon, 4); }
};
const pt = (t: number, lat: number, lon: number, speed: number | null = null, acc: number | null = 5): TrackPoint => ({ t, lat, lon, speed, heading: null, acc, alt: null });
const track = (o: Partial<Track> = {}): Track => ({ id: 't1', startedAt: 0, endedAt: null, tzOffset: 330, status: 'raw', source: 'web', ...S.emptyTrackStats, ...o });
const M = 1 / 111195; // one metre of latitude in degrees

describe('location parsing', () => {
  it('reads typed coordinates', () => {
    near(loc('8.524100, 76.936600'), 8.5241, 76.9366);
    near(loc('8.5241 76.9366'), 8.5241, 76.9366);
    near(loc('Latitude: 8.524100\nLongitude: 76.936600'), 8.5241, 76.9366);
    near(loc(`8°31'26.8"N 76°56'11.8"E`), 8.52411, 76.93661);
    near(loc('-33.8568,151.2153'), -33.8568, 151.2153);
  });
  it('rejects impossible coordinates', () => { expect(loc('98.1, 200.2').kind).toBe('query'); });
  it('prefers the pin over the camera in Google links', () => {
    const r = loc('https://www.google.com/maps/place/Padmanabhaswamy+Temple/@8.4700,76.9000,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d8.482778!4d76.943611!16s');
    near(r, 8.482778, 76.943611);
    expect(r).toMatchObject({ name: 'Padmanabhaswamy Temple' });
  });
  it('reads other Google forms', () => {
    near(loc('https://maps.google.com/?q=25.1972,55.2744'), 25.1972, 55.2744);
    near(loc('https://www.google.com/maps/search/?api=1&query=25.1972%2C55.2744'), 25.1972, 55.2744);
    near(loc('https://www.google.co.in/maps/@9.9312,76.2673,12z'), 9.9312, 76.2673);
    near(loc('https://www.google.com/maps/search/9.931200,+76.267300?x=1'), 9.9312, 76.2673);
    near(loc('https://consent.google.com/m?continue=https://www.google.com/maps/place/X/data%3D!3d9.5!4d76.5'), 9.5, 76.5);
    expect(loc('https://maps.google.com/?q=Munnar,+Kerala')).toEqual({ kind: 'query', query: 'Munnar, Kerala' });
  });
  it('keeps the name shared with a short link', () => {
    expect(loc('Hotel XYZ\nhttps://maps.app.goo.gl/AbC123')).toEqual({ kind: 'short', url: 'https://maps.app.goo.gl/AbC123', name: 'Hotel XYZ' });
  });
  it('does not treat look-alike hosts as Google', () => { expect(loc('https://google.com.evil.example/maps/@1.5,2.5,3z').kind).toBe('none'); });
  it('reads OSM, Apple and geo:', () => {
    near(loc('https://www.openstreetmap.org/?mlat=46.948&mlon=7.4474#map=15/46.9/7.4'), 46.948, 7.4474);
    near(loc('https://www.openstreetmap.org/#map=15/46.9480/7.4474'), 46.948, 7.4474);
    near(loc('https://maps.apple.com/?ll=46.948,7.4474&q=Bern'), 46.948, 7.4474);
    near(loc('geo:46.948,7.4474?z=12'), 46.948, 7.4474);
    expect(loc('geo:0,0?q=46.948,7.4474(Bern Station)')).toMatchObject({ kind: 'coords', name: 'Bern Station' });
  });
  it('reads what other apps really share', () => {
    expect(loc('Madavoorpara Rock Cut Cave Temple\nSanthigiri, Kerala 695589\n0471 000 000\n\nhttps://maps.app.goo.gl/AbC?g_st=awb')).toMatchObject({ kind: 'short', name: 'Madavoorpara Rock Cut Cave Temple' });
    near(loc('Lunch here! https://example.com/menu and https://maps.google.com/?q=8.5241,76.9366 see you'), 8.5241, 76.9366);
    near(loc('Meet at 8.52410,76.93660 around 5'), 8.5241, 76.9366);
    expect(loc('Nice hotel | Booking\nhttps://www.example.com/hotel').kind).toBe('none');
    expect(loc('https://www.google.com/maps/place/Lulu+Mall,+Anayara,+Kerala/data=!4m2!3m1!1s0x3b05:0x1?utm_source=mstt_1&entry=gps')).toEqual({ kind: 'query', query: 'Lulu Mall, Anayara, Kerala' });
  });
  it('finds the position inside a map page', () => {
    expect(S.positionInPage('x;window.APP_INITIALIZATION_STATE=[[[3520.1,76.9015,8.6241],[0,0,0]')).toEqual({ lat: 8.6241, lon: 76.9015, exact: false });
    expect(S.positionInPage('a !3d8.6!4d76.9 b')).toMatchObject({ lat: 8.6, exact: true }); expect(S.positionInPage('<html>')).toBeNull();
  });
  it('passes addresses on for geocoding', () => { expect(loc('MG Road, Kochi').kind).toBe('query'); });
});

describe('journeys', () => {
  // drive 2 km north at 20 m/s, park 10 min with GPS jitter, drive 1 km more
  const pts: TrackPoint[] = []; let t = 1e12, lat = 8.5;
  for (let i = 0; i < 100; i++) { pts.push(pt(t, lat, 76.9, 20)); t += 1000; lat += 20 * M; }
  const parkedAt = t;
  for (let i = 0; i < 120; i++) { pts.push(pt(t, lat + (i % 3) * 2 * M, 76.9, 0)); t += 5000; }
  const leftAt = t;
  for (let i = 0; i < 50; i++) { lat += 20 * M; pts.push(pt(t, lat, 76.9, 20)); t += 1000; }

  it('measures distance without counting jitter', () => {
    const s = S.journeyStats(pts);
    expect(s.distance).toBeGreaterThan(2950); expect(s.distance).toBeLessThan(3050);
    expect(s.maxSpeed).toBe(20);
    expect(s.movingMs).toBeLessThan(200000);
  });
  it('ignores a wild GPS jump', () => {
    const bad = [...pts]; bad.splice(50, 0, pt(pts[49].t + 500, 9.5, 77.9, 20));
    expect(S.journeyStats(bad).distance).toBeCloseTo(S.journeyStats(pts).distance, -1);
  });
  it('finds the stop with arrival and departure', () => {
    const stays = S.detectStays(pts, 5 * 60000);
    expect(stays).toHaveLength(1);
    expect(Math.abs(stays[0].arriveAt - parkedAt)).toBeLessThan(10000);
    expect(Math.abs(stays[0].departAt - leftAt)).toBeLessThan(10000);
  });
  it('adds an arrival at the end and closes it when the next journey starts', () => {
    const tr = S.finishTrack(track({ startedAt: pts[0].t }), pts);
    const stops = S.buildStops(tr, pts, 300000);
    expect(stops).toHaveLength(2);
    expect(stops[1].departAt).toBeNull();
    const next = track({ id: 't2', startedAt: t + 3600000, pointCount: 5, start: { lat, lon: 76.9 } });
    expect(S.linkStops(stops, [tr, { ...next, start: { lat: 9, lon: 77 } }])).toEqual([]);
    expect(S.linkStops(stops, [tr, next])[0].departAt).toBe(next.startedAt);
    expect(S.buildStops(tr, pts, 300000).map((s) => s.id)).toEqual(stops.map((s) => s.id));
  });
  it('files a journey under its local day', () => {
    expect(S.dayKey(Date.parse('2026-12-25T20:00:00Z'), 330)).toBe('2026-12-26');
    expect(S.trackDays(track({ startedAt: Date.parse('2026-12-25T17:00:00Z'), endedAt: Date.parse('2026-12-25T21:00:00Z') }))).toEqual(['2026-12-25', '2026-12-26']);
  });
  it('splits journeys on long stays and restarts on movement', () => {
    const g = new S.Segmenter(30 * 60000); const ev: string[] = [];
    const feed = (p: TrackPoint) => { const e = g.feed(p); if (ev.at(-1) !== e) ev.push(e); };
    let tt = 0, la = 8;
    feed(pt(tt, la, 76));
    for (let i = 0; i < 20; i++) { tt += 5000; la += 60 * M; feed(pt(tt, la, 76)); }
    for (let i = 0; i < 40; i++) { tt += 60000; feed(pt(tt, la + (i % 2) * 10 * M, 76)); }
    for (let i = 0; i < 5; i++) { tt += 5000; la += 60 * M; feed(pt(tt, la, 76)); }
    expect(ev).toEqual(['idle', 'start', 'record', 'end', 'idle', 'start', 'record']);
  });
  it('matches visits to a place', () => {
    const s = (id: string, o: Partial<Stop>): Stop => ({ id, trackId: 't', lat: 8, lon: 76, arriveAt: 1, departAt: 2, tzOffset: 0, ...o });
    expect(S.visitsOf({ id: 'p', lat: 8, lon: 76 }, [s('a', {}), s('b', { arriveAt: 5, lat: 8 + 50 * M }), s('c', { lat: 9 }), s('d', { poiId: 'other' })]).map((v) => v.stopId)).toEqual(['b', 'a']);
  });
  it('filters speed noise and admits when it has none', () => {
    const f = new S.SpeedFilter();
    f.push(0, 20, 5); f.push(1000, 21, 5);
    expect(f.push(2000, 90, 5)).toBe(21);
    expect(f.push(20000, null, 5)).toBeNull();
  });
});

describe('navigation', () => {
  const points = [0, 500, 1000].map((m) => ({ lat: 8 + m * M, lon: 76 })).concat([{ lat: 8 + 1000 * M, lon: 76.01 }]);
  const cum = S.cumulative(points);
  const route: S.Route = { provider: 'x', points, cum, distance: cum[3], duration: 200, steps: [
    { at: 0, type: 'depart', text: 'Start' }, { at: cum[2], type: 'turn', modifier: 'right', text: 'Turn right' }, { at: cum[3], type: 'arrive', text: 'Arrive' }] };
  it('tracks progress and the next turn', () => {
    const p = S.routeProgress(route, { lat: 8 + 700 * M, lon: 76.00005 });
    expect(p.next?.text).toBe('Turn right'); expect(p.toNext).toBeCloseTo(300, -1); expect(p.offRoute).toBeLessThan(10);
  });
  it('notices leaving the route', () => { expect(S.routeProgress(route, { lat: 8 + 700 * M, lon: 75.99 }, 650).offRoute).toBeGreaterThan(500); });
  it('speaks each direction once, in time, and names a turn that follows at once', () => {
    let told: S.Told | null = null; const at = (m: number, v: number | null = 10) => { const g = S.spokenGuide(route, S.routeProgress(route, { lat: 8 + m * M, lon: 76 }, m), v, told); told = g.told; return g.text; };
    expect(at(0)).toBe('Continue for 1 kilometre, then turn right'); expect(at(50)).toBeNull(); expect(at(300)).toBeNull();
    expect(at(710)).toBe('In 290 metres, turn right'); expect(at(800)).toBeNull(); expect(at(960)).toBe('Turn right'); expect(at(975)).toBeNull();
    const close = { ...route, steps: [route.steps[0], route.steps[1], { at: cum[2] + 90, type: 'turn', modifier: 'left', text: 'Turn left' }, route.steps[2]] };
    expect(S.spokenGuide(close, S.routeProgress(close, { lat: 8 + 970 * M, lon: 76 }, 900), 10, null).text).toBe('Turn right, then turn left');
    expect(S.routeProgress(route, { lat: 8 + 500 * M, lon: 76 }).bearing).toBeCloseTo(0, 0);
  });
  it('lists places coming up, then the rest, and drops them once passed', () => {
    const at = (id: string, m: number, lon = 76.001) => ({ id, lat: 8 + m * M, lon }), ps = [at('far', 900), at('near', 300), at('side', 500, 76.09), at('gone', 9e6)];
    const on = S.placesAlong(route, ps), ids = (along: number, m: number) => S.nearbyPlaces(ps, on, along, { lat: 8 + m * M, lon: 76 }).map((x) => `${x.place.id}${x.ahead ? '' : '*'}`);
    expect(on.near.along).toBeCloseTo(300, -1); expect(on.near.off).toBeCloseTo(110, -1);
    expect(ids(0, 0)).toEqual(['near', 'far', 'side*']); expect(ids(600, 600)).toEqual(['far', 'near*', 'side*']);
  });
  it('writes instructions', () => {
    expect(S.instructionText('roundabout', 'right', 'NH 66', 2)).toBe('At the roundabout, take the 2nd exit onto NH 66');
    expect(S.instructionText('turn', 'left', 'MG Road')).toBe('Turn left onto MG Road');
  });
  it('orders stops, keeping start and end', () => {
    const line = [0, 30, 10, 20, 40].map((k) => ({ lat: 8 + k / 100, lon: 76 }));
    expect(S.optimizeOrder(S.straightLineMatrix(line), true)).toEqual([0, 2, 3, 1, 4]);
  });
  it('round-trips polylines', () => {
    const d = S.decodePolyline(S.encodePolyline(points)); expect(d[3].lon).toBeCloseTo(76.01, 5); expect(d).toHaveLength(4);
  });
});

describe('import and export', () => {
  const poi: Poi & { folder: string } = { id: 'p', name: 'Tea & <Hills>', lat: 10.0889, lon: 77.0595, categoryIds: [], tags: ['tea', 'hill'], favorite: true, createdAt: 1.7e12, description: 'a, "b"', folder: 'Kerala' };
  const tr = { name: 'Day 1', points: [pt(1.7e12, 10, 77, 12.5), pt(1.7e12 + 1000, 10.001, 77.001, 13)] };
  it('GPX survives a round trip', () => {
    const r = S.importFile('a.gpx', S.toGpx({ pois: [poi], tracks: [tr] }));
    expect(r.places[0]).toMatchObject({ name: 'Tea & <Hills>'.replace(/<[^>]+>/g, '').trim() || expect.anything(), lat: 10.0889, folder: 'Kerala' });
    expect(r.tracks[0].points).toEqual(tr.points);
  });
  it('KML, GeoJSON and CSV survive a round trip', () => {
    for (const [n, s] of [['a.kml', S.toKml({ pois: [poi] })], ['a.geojson', S.toGeoJson({ pois: [poi] })], ['a.csv', S.poisToCsv([poi])]]) {
      const r = S.importFile(n, s); expect(r.places).toHaveLength(1); expect(r.places[0]).toMatchObject({ lat: 10.0889, lon: 77.0595, folder: 'Kerala' });
    }
    expect(S.importFile('a.csv', S.poisToCsv([poi])).places[0]).toMatchObject({ description: 'a, "b"', tags: ['tea', 'hill'] });
  });
  it('explains bad files', () => {
    expect(() => S.importFile('a.csv', 'name,foo\nx,1')).toThrow(/latitude/);
    expect(() => S.importFile('a.gpx', '<gpx><wpt></gpx>')).toThrow(/damaged/);
    expect(S.importFile('a.csv', 'name,lat,lng\nA,999,1\nB,1,2').skipped).toBe(1);
  });
  it('neutralises spreadsheet formulas', () => { expect(S.toCsv([['=HYPERLINK("x")', -5.5]])).toContain(`"'=HYPERLINK(""x"")",-5.5`); });
});

describe('analytics', () => {
  it('adds up real records only', () => {
    const a = S.travelStats([], []); expect(a.distance).toBe(0); expect(a.averagePerDay).toBe(0); expect(a.longest).toBeNull();
    const d = Date.parse('2026-12-20T05:00:00Z');
    const b = S.travelStats([track({ id: 'a', startedAt: d, endedAt: d + 1, distance: 1000, countries: ['India'] }), track({ id: 'b', startedAt: d + 5, endedAt: d + 6, distance: 3000 })],
      [{ id: 's', trackId: 'a', lat: 8, lon: 76, arriveAt: d, departAt: null, tzOffset: 330, city: 'Kochi', name: 'Home' }, { id: 's2', trackId: 'a', lat: 8, lon: 76, arriveAt: d, departAt: null, tzOffset: 330 }]);
    expect(b).toMatchObject({ distance: 4000, journeys: 2, days: 1, countries: ['India'], cities: ['Kochi'], averagePerDay: 4000 });
    expect(b.mostVisited[0]).toMatchObject({ name: 'Home', count: 2 }); expect(b.longest?.id).toBe('b');
  });
});

describe('sync rules', () => {
  it('never lets an older remote copy replace an unsent edit', () => {
    expect(S.remoteWins({ updatedAt: 10, dirty: true }, { updatedAt: 9 })).toBe(false);
    expect(S.remoteWins({ updatedAt: 10, dirty: false }, { updatedAt: 9 })).toBe(true);
    expect(S.nextStamp(100, 50)).toBe(101);
  });
});

describe('choosing a route', () => {
  const mk = (km: number, min: number, bend: number, x: Partial<S.Route> = {}): S.Route => { const points = Array.from({ length: 11 }, (_, i) => ({ lat: 8.5 + i * 0.01, lon: 76.9 + Math.sin(i / 10 * Math.PI) * bend })); return { provider: 'Valhalla', points, cum: S.cumulative(points), distance: km * 1000, duration: min * 60, steps: [], ...x }; };
  const roads = (total: number, main: number, small: number, toll = 0) => ({ total: total * 1000, main: main * 1000, small: small * 1000, toll: toll * 1000 });
  const lanes = mk(10, 20, 0, { roads: roads(10, 3, 5) }), highway = mk(13, 24, 0.03, { roads: roads(13, 12, 0.5) }), tolled = mk(12, 17, -0.03, { roads: roads(12, 12, 0, 6), toll: true });
  const first = (c: Partial<S.RouteChoice>) => S.rankRoutes([lanes, highway, tolled], { ...S.NO_CHOICE, ...c })[0];
  it('puts the best one first for what was asked', () => {
    expect(first({})).toBe(tolled); expect(first({ avoidTolls: true })).toBe(lanes); expect(first({ avoidTolls: true, avoidNarrow: true })).toBe(highway); expect(first({ avoidTolls: true, prefer: 'wide' })).toBe(highway); expect(first({ prefer: 'wide' })).toBe(tolled);
  });
  it('does not guess about roads it knows nothing of', () => { const unknown = mk(9, 30, 0.01); expect(S.rankRoutes([unknown, highway], { ...S.NO_CHOICE, prefer: 'wide' })[0]).toBe(unknown); expect(S.rankRoutes([tolled, unknown], { ...S.NO_CHOICE, prefer: 'wide', avoidTolls: true })[0]).toBe(unknown); });
  it('drops the same road offered twice', () => { expect(S.distinctRoutes([lanes, mk(10.02, 20.5, 0), highway, tolled, mk(20, 40, 0.09)])).toEqual([lanes, highway, tolled]); });
  it('counts kinds of road', () => {
    expect(S.roadFacts([{ length: 2, road_class: 'primary' }, { length: 1, road_class: 'residential' }, { length: 1, road_class: 'unclassified', lane_count: 1 }, { length: 1, road_class: 'unclassified', lane_count: 2 }, { length: 3, road_class: 'motorway', toll: true }])).toEqual({ total: 8000, main: 5000, small: 2000, toll: 3000 });
  });
});

it('tells a walk from a drive', () => {
  expect(S.onFoot({ distance: 2500, movingMs: 30 * 60000, maxSpeed: 2.1 })).toBe(true);
  expect(S.onFoot({ distance: 2500, movingMs: 30 * 60000, maxSpeed: 9 })).toBe(false); // a traffic jam
  expect(S.onFoot({ distance: 20000, movingMs: 30 * 60000, maxSpeed: 0 })).toBe(false);
});

describe('going back the same way', () => {
  const pts = (l: [number, number][]) => l.map(([lat, lon], i): S.TrackPoint => ({ t: 1e12 + i * 1000, lat, lon, speed: 10, heading: null, acc: 5, alt: null }));
  const lerp = (a: number[], b: number[], n: number) => Array.from({ length: n }, (_, i): [number, number] => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
  const wobble = (l: [number, number][]) => l.map(([a, b], i): [number, number] => [a + (i % 2 ? 2e-5 : -2e-5), b + (i % 3 ? 2e-5 : -2e-5)]);
  // out: 1.1 km north, then right (east) 1.1 km
  const out = pts(wobble([...lerp([8.5, 76.9], [8.51, 76.9], 100), ...lerp([8.51, 76.9], [8.51, 76.91], 101)])), r = S.retraceRoute(out)!;
  it('turns a recording round, with its one real corner the other way', () => {
    expect(r.back).toBe(true); expect(r.distance).toBeGreaterThan(2150); expect(r.distance).toBeLessThan(2300);
    expect(S.haversine(r.points.at(-1)!, { lat: 8.5, lon: 76.9 })).toBeLessThan(15); expect(r.points.length).toBeLessThan(12);
    expect(r.steps.map((s) => s.text)).toEqual(['Go back the way you came', 'Turn left', 'You are back where the journey started']); expect(Math.abs(r.steps[1].at - 1100)).toBeLessThan(40); // came turning right
  });
  it('starts from where you are, and leads onto the path from elsewhere', () => {
    const j = S.joinAt(r, { lat: 8.51, lon: 76.905 }); expect(Math.abs(j.along - 550)).toBeLessThan(20); expect(j.off).toBeLessThan(10);
    const rest = S.routeFrom(r, j.along); expect(Math.abs(rest.distance - (r.distance - j.along))).toBeLessThan(5); expect(Math.abs(rest.steps[1].at - 550)).toBeLessThan(40); expect(rest.steps.at(-1)!.at).toBeCloseTo(rest.distance, 0);
    const points = [{ lat: 8.52, lon: 76.905 }, rest.points[0]], cum = S.cumulative(points), all = S.joinRoutes({ provider: 'x', points, cum, distance: cum[1], duration: 60, steps: [{ at: 0, type: 'depart', text: 'Start' }, { at: cum[1], type: 'arrive', text: 'Arrive' }] }, rest);
    expect(all.steps.map((s) => s.type)).toEqual(['depart', 'continue', 'turn', 'arrive']); expect(all.steps.at(-1)!.at).toBeCloseTo(all.cum.at(-1)!, 0);
  });
  it('does the whole of a loop that ends where it began', () => { const loop = S.retraceRoute(pts([...lerp([8.5, 76.9], [8.51, 76.9], 50), ...lerp([8.51, 76.9], [8.51, 76.91], 50), ...lerp([8.51, 76.91], [8.5, 76.91], 50), ...lerp([8.5, 76.91], [8.5, 76.9], 50), [8.5, 76.9]]))!; expect(S.joinAt(loop, { lat: 8.5, lon: 76.9 }).along).toBeLessThan(20); });
  it('has nothing to offer for a journey of a few steps', () => expect(S.retraceRoute(pts([[8.5, 76.9], [8.50002, 76.9]]))).toBeNull());
});

it('stores movement only, and still finds the stop in between', () => {
  const m = new S.MoveFilter(), raw: S.TrackPoint[] = []; let t = 1e12, lat = 8.5;
  const go = (n: number, step: number, speed: number) => { for (let i = 0; i < n; i++) { t += 1000; lat += step; raw.push({ t, lat: lat + (step ? 0 : (i % 3) * 2e-5), lon: 76.9, speed, heading: null, acc: 5, alt: null }); } };
  go(300, 0.0001, 11); const arrived = t; go(1200, 0, 0.1); const left = t; go(300, 0.0001, 11);
  const kept = raw.filter((p) => m.accept(p)); expect(kept.length).toBeGreaterThan(590); expect(kept.length).toBeLessThan(610);
  const [stay] = S.detectStays(kept, 5 * 60000); expect(Math.abs(stay.arriveAt - arrived)).toBeLessThan(15000); expect(Math.abs(stay.departAt - left)).toBeLessThan(15000);
  expect(Math.abs(S.journeyStats(kept).distance - S.journeyStats(raw).distance)).toBeLessThan(30);
});
