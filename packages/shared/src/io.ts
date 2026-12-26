import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { LatLon, Poi, TrackPoint, Trip } from './types.ts';
import { decodePolyline, validCoords } from './geo.ts';

export type ImportedPlace = LatLon & Partial<Pick<Poi, 'name' | 'description' | 'address' | 'notes' | 'tags' | 'city' | 'country' | 'website' | 'phone'>> & { folder?: string };
export interface ImportResult { places: ImportedPlace[]; tracks: { name?: string; points: TrackPoint[] }[]; routes: { name?: string; stops: ImportedPlace[] }[]; skipped: number }

const x = (s: unknown) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const iso = (t: number) => new Date(t).toISOString();

// ---------- export ----------
export interface ExportTrack { name: string; points: TrackPoint[] }
export interface ExportData { pois?: (Poi & { folder?: string })[]; tracks?: ExportTrack[]; trips?: Trip[] }

export function toGpx({ pois = [], tracks = [], trips = [] }: ExportData): string {
  const wpt = pois.map((p) => `  <wpt lat="${p.lat}" lon="${p.lon}"><time>${iso(p.createdAt)}</time><name>${x(p.name)}</name>${p.description ? `<desc>${x(p.description)}</desc>` : ''}${p.folder ? `<type>${x(p.folder)}</type>` : ''}</wpt>`);
  const rte = trips.map((t) => `  <rte><name>${x(t.name)}</name>${t.stops.map((s) => `<rtept lat="${s.lat}" lon="${s.lon}"><name>${x(s.name)}</name></rtept>`).join('')}</rte>`);
  const rtrk = trips.filter((t) => t.route).map((t) => `  <trk><name>${x(t.name)} (route)</name><trkseg>${decodePolyline(t.route!.polyline).map((p) => `<trkpt lat="${p.lat}" lon="${p.lon}"/>`).join('')}</trkseg></trk>`);
  const trk = tracks.map((t) => `  <trk><name>${x(t.name)}</name><trkseg>\n${t.points.map((p) => `    <trkpt lat="${p.lat}" lon="${p.lon}">${p.alt !== null ? `<ele>${p.alt}</ele>` : ''}<time>${iso(p.t)}</time>${p.speed !== null || p.heading !== null || p.acc !== null ? `<extensions>${p.speed !== null ? `<speed>${p.speed}</speed>` : ''}${p.heading !== null ? `<course>${p.heading}</course>` : ''}${p.acc !== null ? `<accuracy>${p.acc}</accuracy>` : ''}</extensions>` : ''}</trkpt>`).join('\n')}\n  </trkseg></trk>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="GoTo" xmlns="http://www.topografix.com/GPX/1/1">\n${[...wpt, ...rte, ...rtrk, ...trk].join('\n')}\n</gpx>\n`;
}

export function toKml({ pois = [], tracks = [], trips = [] }: ExportData): string {
  const pm = (name: string, geom: string, desc?: string) => `<Placemark><name>${x(name)}</name>${desc ? `<description>${x(desc)}</description>` : ''}${geom}</Placemark>`;
  const point = (p: LatLon) => `<Point><coordinates>${p.lon},${p.lat}</coordinates></Point>`;
  const line = (ps: LatLon[]) => `<LineString><tessellate>1</tessellate><coordinates>${ps.map((p) => `${p.lon},${p.lat}`).join(' ')}</coordinates></LineString>`;
  const folders = new Map<string, string[]>();
  for (const p of pois) { const f = p.folder ?? 'Uncategorized'; folders.set(f, [...(folders.get(f) ?? []), pm(p.name, point(p), p.description)]); }
  const body = [
    ...[...folders].map(([f, c]) => `<Folder><name>${x(f)}</name>${c.join('')}</Folder>`),
    ...trips.map((t) => `<Folder><name>${x(t.name)}</name>${t.stops.map((s) => pm(s.name, point(s), s.note)).join('')}${t.route ? pm('Route', line(decodePolyline(t.route.polyline))) : ''}</Folder>`),
    ...tracks.map((t) => pm(t.name, line(t.points))),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>GoTo</name>\n${body.join('\n')}\n</Document></kml>\n`;
}

export function toGeoJson({ pois = [], tracks = [], trips = [] }: ExportData): string {
  const f = (geometry: unknown, properties: unknown) => ({ type: 'Feature', geometry, properties });
  return JSON.stringify({
    type: 'FeatureCollection', features: [
      ...pois.map(({ lat, lon, ...p }) => f({ type: 'Point', coordinates: [lon, lat] }, p)),
      ...trips.map((t) => f({ type: 'LineString', coordinates: (t.route ? decodePolyline(t.route.polyline) : t.stops).map((s) => [s.lon, s.lat]) }, { name: t.name, stops: t.stops })),
      ...tracks.map((t) => f({ type: 'LineString', coordinates: t.points.map((p) => (p.alt === null ? [p.lon, p.lat] : [p.lon, p.lat, p.alt])) }, { name: t.name, times: t.points.map((p) => iso(p.t)), speeds: t.points.map((p) => p.speed) })),
    ],
  });
}

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-?\d+(\.\d+)?$/.test(s))) s = `'${s}`; // no spreadsheet formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: unknown[][]) => '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

export const poisToCsv = (pois: (Poi & { folder?: string })[]) => toCsv([
  ['name', 'latitude', 'longitude', 'address', 'city', 'region', 'country', 'folder', 'tags', 'favorite', 'description', 'notes', 'website', 'phone', 'created'],
  ...pois.map((p) => [p.name, p.lat, p.lon, p.address, p.city, p.region, p.country, p.folder, p.tags.join('; '), p.favorite ? 'yes' : '', p.description, p.notes, p.website, p.phone, iso(p.createdAt)]),
]);
export const tracksToCsv = (tracks: ExportTrack[]) => toCsv([
  ['journey', 'time', 'latitude', 'longitude', 'speed_kmh', 'heading', 'accuracy_m', 'altitude_m'],
  ...tracks.flatMap((t) => t.points.map((p) => [t.name, iso(p.t), p.lat, p.lon, p.speed === null ? '' : (p.speed * 3.6).toFixed(1), p.heading, p.acc, p.alt])),
]);

// ---------- import ----------
const arr = <T,>(v: T | T[] | undefined): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const str = (v: unknown): string | undefined => {
  const s = typeof v === 'object' && v ? (v as Record<string, unknown>)['#text'] : v;
  const r = s === undefined || s === null ? '' : String(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return r || undefined;
};
const num = (v: unknown): number | null => { const n = parseFloat(String(typeof v === 'object' && v ? (v as Record<string, unknown>)['#text'] : v)); return Number.isFinite(n) ? n : null; };

export function parseCsvRows(text: string): string[][] {
  const s = text.replace(/^\ufeff/, ''), head = s.split('\n')[0];
  const sep = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function importFile(name: string, text: string): ImportResult {
  const res: ImportResult = { places: [], tracks: [], routes: [], skipped: 0 };
  const place = (lat: number | null, lon: number | null, p: Omit<ImportedPlace, 'lat' | 'lon'>) => {
    if (lat === null || lon === null || !validCoords(lat, lon)) { res.skipped++; return null; }
    const o = { lat, lon, ...p }; return o;
  };
  const add = (p: ImportedPlace | null) => { if (p) res.places.push(p); };
  const ext = name.toLowerCase().split('.').pop(), t = text.trimStart();

  if (ext === 'json' || ext === 'geojson' || t.startsWith('{')) {
    const g = JSON.parse(text) as any;
    const feats = g.type === 'FeatureCollection' ? g.features : g.type === 'Feature' ? [g] : [];
    for (const f of feats) {
      const c = f?.geometry?.coordinates, pr = f?.properties ?? {};
      if (f?.geometry?.type === 'Point') add(place(num(c?.[1]), num(c?.[0]), {
        name: str(pr.name ?? pr.title ?? pr.Title ?? pr.location?.name), description: str(pr.description), address: str(pr.address ?? pr.location?.address), notes: str(pr.notes),
        city: str(pr.city), country: str(pr.country), website: str(pr.website), phone: str(pr.phone), folder: str(pr.folder), tags: Array.isArray(pr.tags) ? pr.tags.map(String) : undefined,
      }));
      else if (f?.geometry?.type === 'LineString' && Array.isArray(pr.times) && pr.times.length === c.length) res.tracks.push({
        name: str(pr.name), points: c.map((q: number[], i: number) => ({ lon: q[0], lat: q[1], alt: q[2] ?? null, t: Date.parse(pr.times[i]), speed: pr.speeds?.[i] ?? null, heading: null, acc: null })),
      });
      else res.skipped++;
    }
    return res;
  }
  if (ext === 'gpx' || ext === 'kml' || t.startsWith('<')) {
    if (/<!ENTITY/i.test(text)) throw new Error('This file contains entity definitions, which GoTo does not accept.');
    if (XMLValidator.validate(text) !== true) throw new Error('This file is damaged: it is not valid XML.');
    const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, parseTagValue: false }).parse(text) as any;
    if (doc.gpx !== undefined) {
      const g = doc.gpx || {};
      const wp = (w: any) => place(num(w['@lat']), num(w['@lon']), { name: str(w.name), description: str(w.desc ?? w.cmt), folder: str(w.type) });
      arr(g.wpt).forEach((w) => add(wp(w)));
      for (const r of arr<any>(g.rte)) res.routes.push({ name: str(r.name), stops: arr(r.rtept).map(wp).filter((p): p is ImportedPlace => !!p) });
      for (const k of arr<any>(g.trk)) {
        const points: TrackPoint[] = [];
        for (const seg of arr<any>(k.trkseg)) for (const p of arr<any>(seg?.trkpt)) {
          const lat = num(p['@lat']), lon = num(p['@lon']), time = Date.parse(str(p.time) ?? '');
          if (lat === null || lon === null || !validCoords(lat, lon) || !Number.isFinite(time)) { res.skipped++; continue; }
          const e = p.extensions?.TrackPointExtension ?? p.extensions ?? {};
          points.push({ lat, lon, t: time, alt: num(p.ele), speed: num(e.speed ?? p.speed), heading: num(e.course ?? p.course), acc: num(e.accuracy) });
        }
        if (points.length > 1) res.tracks.push({ name: str(k.name), points: points.sort((a, b) => a.t - b.t) });
      }
      return res;
    }
    if (doc.kml !== undefined) {
      const walk = (n: any, folder?: string) => {
        for (const pm of arr<any>(n?.Placemark)) {
          const c = str(pm.Point?.coordinates)?.split(',').map(Number);
          if (c) add(place(c[1] ?? null, c[0] ?? null, { name: str(pm.name), description: str(pm.description), address: str(pm.address), folder }));
          else res.skipped++;
        }
        for (const f of arr<any>(n?.Folder)) walk(f, [folder, str(f.name)].filter(Boolean).join(' / ') || undefined);
        for (const d of arr<any>(n?.Document)) walk(d, folder);
      };
      walk(doc.kml);
      return res;
    }
    throw new Error('This XML file is neither GPX nor KML.');
  }
  const rows = parseCsvRows(text), h = (rows.shift() ?? []).map((c) => c.trim().toLowerCase());
  const col = (...names: string[]) => h.findIndex((c) => names.includes(c));
  const iLat = col('latitude', 'lat', 'y'), iLon = col('longitude', 'lon', 'lng', 'long', 'x');
  if (iLat < 0 || iLon < 0) throw new Error('This CSV needs a header row with "latitude" and "longitude" columns.');
  const c = { name: col('name', 'title'), address: col('address'), city: col('city'), country: col('country'), folder: col('folder', 'category', 'type'), tags: col('tags'), description: col('description', 'desc'), notes: col('notes', 'note'), website: col('website', 'url'), phone: col('phone') };
  for (const r of rows) {
    const g = (i: number) => (i >= 0 ? str(r[i]?.replace(/^'(?=[=+@-])/, '')) : undefined);
    add(place(num(r[iLat]), num(r[iLon]), { name: g(c.name), address: g(c.address), city: g(c.city), country: g(c.country), folder: g(c.folder), description: g(c.description), notes: g(c.notes), website: g(c.website), phone: g(c.phone), tags: g(c.tags)?.split(/[;,]/).map((s) => s.trim()).filter(Boolean) }));
  }
  return res;
}
