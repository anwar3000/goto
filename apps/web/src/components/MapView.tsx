import { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { AttributionControl, Map as GlMap, Marker, ScaleControl, setWorkerUrl, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { bboxOf, bearing, formatCoords, routePiece, sampleTrack, type LatLon } from '@goto/shared';
import { useData, settings } from '../store/data.ts';
import { report, toast, ui, useUi, type Found } from '../store/ui.ts';
import { usePower } from '../lib/power.ts';
import { switchTo, useNav } from '../store/nav.ts';
import { useLoc } from '../lib/location.ts';
import { useRec } from '../lib/recorder.ts';
import { reverse } from '../lib/places.ts';
import { mapApi } from '../lib/mapapi.ts';
import { isVisible, lookOf, openPoi } from '../lib/pois.ts';
import { blankStyle, cacheable, installCache, loadStyle } from '../lib/mapstyle.ts';
import { ICONS } from './Icons.tsx';

setWorkerUrl(workerUrl);
const icons = new Map<string, HTMLImageElement>();
async function loadIcons() {
  await new Promise((r) => setTimeout(r)); // React cannot render these from inside the effect that asks for them
  await Promise.all(Object.entries(ICONS).map(async ([k, I]) => {
    if (icons.has(k)) return;
    const d = document.createElement('div'), root = createRoot(d);
    flushSync(() => root.render(<I color="#fff" size={40} strokeWidth={2.4} />));
    const img = new Image(40, 40); img.src = `data:image/svg+xml,${encodeURIComponent(d.innerHTML)}`;
    root.unmount(); await img.decode(); icons.set(k, img);
  }));
}
function pinImage(icon: string, color: string, big: boolean): ImageData {
  const s = big ? 92 : 68, c = document.createElement('canvas'); c.width = c.height = s;
  const x = c.getContext('2d')!, r = s / 2;
  x.fillStyle = '#fff'; x.beginPath(); x.roundRect(2, 2, s - 4, s - 4, s * 0.28); x.fill();
  x.fillStyle = color; x.beginPath(); x.roundRect(7, 7, s - 14, s - 14, s * 0.22); x.fill();
  const i = icons.get(icon) ?? icons.get('pin'), k = s * 0.54; if (i) x.drawImage(i, r - k / 2, r - k / 2, k, k);
  return x.getImageData(0, 0, s, s);
}
/* eslint-disable @typescript-eslint/no-explicit-any */
/** Thin from afar, broad close up. */
const wide = (far: any, near: any): any => ['interpolate', ['linear'], ['zoom'], 14, far, 18, near];
function arrowHead(): ImageData {
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d')!;
  x.beginPath(); x.moveTo(32, 6); x.lineTo(56, 46); x.lineTo(8, 46); x.closePath(); x.lineJoin = 'round'; x.strokeStyle = '#2A0A52'; x.lineWidth = 8; x.stroke(); x.fillStyle = '#fff'; x.fill();
  return x.getImageData(0, 0, 64, 64);
}
const fc = (features: any[]): any => ({ type: 'FeatureCollection', features });
const pt = (p: LatLon, properties: object) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties });
const line = (ps: LatLon[], properties: object = {}) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: ps.map((p) => [p.lon, p.lat]) }, properties });

export function MapView({ dark }: { dark: boolean }) {
  const el = useRef<HTMLDivElement>(null), ref = useRef<GlMap | null>(null);
  // Maps made of pictures turn their street names upside down with the road, so directions use the map that keeps them upright.
  const driving = useNav((s) => !!s.route), driveMap = useUi((s) => s.prefs.driveMap), clear = driving && driveMap === 'clear';
  const chosen = useUi((s) => s.prefs.mapStyle), styleId = clear ? 'auto' : chosen, shown = useRef(styleId); shown.current = styleId;
  const traffic = useUi((s) => s.prefs.traffic), online = useUi((s) => s.online);
  const googleKey = useData((s) => s.settings.settings?.keys?.google);

  /** Only GoTo's own street map has a dark version; satellite is dark whatever the theme. */
  const night = useRef(false); night.current = (dark && (styleId === 'auto' || (styleId.startsWith('google') && !googleKey))) || ['satellite', 'google-sat'].includes(styleId);

  useEffect(() => {
    installCache();
    let at = { c: [76.9366, 8.5241] as [number, number], z: 4 };
    try { at = JSON.parse(localStorage.getItem('goto.view') ?? '') ?? at; } catch { /* first visit */ }
    const map = new GlMap({
      container: el.current!, style: blankStyle(dark), center: at.c, zoom: at.z, attributionControl: false, maxPitch: 60, fadeDuration: 150,
      transformRequest: (url) => (cacheable(url) ? { url: url.replace('https://', 'kept://') } : { url }),
    });
    ref.current = map; mapApi.attach(map);
    if (import.meta.env.DEV || location.hostname === 'localhost') (window as any).__map = map;
    map.addControl(new AttributionControl({ compact: true }), 'bottom-left');
    map.addControl(new ScaleControl({ maxWidth: 90 }), 'bottom-left');

    const src = (id: string) => map.getSource(id) as GeoJSONSource | undefined;
    const image = (icon: string, color: string, big: boolean) => { const id = `${big ? 'P' : 'p'}:${icon}:${color}`; if (!map.hasImage(id)) map.addImage(id, pinImage(icon, color, big), { pixelRatio: 2 }); return id; };

    function drawPois() {
      const { poi, category } = useData.getState(), { poiId, found: all, foundSel } = useUi.getState(), found = all.filter((x) => !x.googleId || (shown.current.startsWith('google') && settings().keys?.google)), sel = poiId ? poi[poiId] : undefined;
      src('pois')?.setData(fc(Object.values(poi).filter((p) => p.id !== poiId && isVisible(p, category)).map((p) => { const l = lookOf(p, category); return pt(p, { id: p.id, name: p.shortName || p.name, color: l.color, img: image(l.icon, l.color, false), fav: p.favorite ? 0 : 1 }); })));
      const look = sel && lookOf(sel, category), f = found.find((x) => x.id === foundSel);
      src('sel')?.setData(fc([...(sel ? [pt(sel, { name: sel.name, img: image(look!.icon, look!.color, true) })] : []), ...(f ? [pt(f, { name: f.name, img: image(f.kind && ICONS[f.kind] ? f.kind : 'pin', '#1D5FA8', true) })] : [])]));
      src('found')?.setData(fc(found.filter((x) => x.id !== foundSel).map((x) => pt(x, { id: x.id, name: x.name, badge: x.badge ?? '', img: image(x.kind && ICONS[x.kind] ? x.kind : 'pin', '#1D5FA8', false) }))));
    }
    function drawLines() {
      const { routes, tracks, stops } = useUi.getState(), nav = useNav.getState();
      const rs = nav.route && !routes ? [...(useUi.getState().altsOpen ? nav.alts : []).map((a, i) => line(a.route.points, { main: 0, i })), line(nav.route.points, { main: 1, i: -1 })] : routes ? routes.routes.map((r, i) => line(r.points, { main: i === routes.sel ? 1 : 0, i })).sort((a, b) => (a.properties as any).main - (b.properties as any).main) : [];
      src('route')?.setData(fc(rs));
      src('route-ends')?.setData(fc([...(nav.route && !routes ? [...nav.via, nav.to!] : routes ? [...routes.via, routes.to] : [])].map((p, i, a) => pt(p, { n: i === a.length - 1 ? '' : String(i + 1), last: i === a.length - 1 ? 1 : 0 }))));
      src('tracks')?.setData(fc(tracks.filter((t) => t.points.length > 1).map((t) => line(t.points, { color: t.color, id: t.id }))));
      src('stops')?.setData(fc(stops.map((s, i) => pt(s, { id: s.id, n: String(i + 1) }))));
    }
    /** A white arrow on the road itself, through the next turn. */
    let turnAt = NaN;
    function drawTurn(force = false) {
      const { route, progress, arrived } = useNav.getState(), n = route && !arrived && !useUi.getState().routes ? progress?.next : null, at = n && !['arrive', 'waypoint'].includes(n.type) ? n.at : NaN;
      if (!force && Object.is(at, turnAt)) return; turnAt = at;
      const ps = route && !Number.isNaN(at) ? routePiece(route, at - 35, at + 32) : [], end = ps.length > 1 ? ps.slice(-2) : null;
      src('turn')?.setData(fc(end ? [line(ps), pt(end[1], { dir: bearing(end[0], end[1]) })] : []));
    }
    function drawLive() { const p = useRec.getState().points; src('live')?.setData(fc(p.length > 1 ? [line(p)] : [])); }

    function decorate() {
      if (map.getSource('pois')) return;
      for (const id of ['tracks', 'live', 'route', 'turn', 'route-ends', 'stops', 'found', 'sel']) map.addSource(id, { type: 'geojson', data: fc([]) });
      map.addSource('pois', { type: 'geojson', data: fc([]), cluster: true, clusterRadius: 38, clusterMaxZoom: 13 });
      const text = !!map.getStyle().glyphs, font = { 'text-font': ['Noto Sans Bold'] }, round = { 'line-cap': 'round', 'line-join': 'round' } as const;
      const halo = { 'text-color': night.current ? '#fff' : '#14211C', 'text-halo-color': night.current ? '#0F1613' : '#fff', 'text-halo-width': 1.6 };
      map.addLayer({ id: 'tracks-case', type: 'line', source: 'tracks', layout: round, paint: { 'line-color': '#fff', 'line-width': 7, 'line-opacity': 0.8 } });
      map.addLayer({ id: 'tracks', type: 'line', source: 'tracks', layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': 4 } });
      map.addLayer({ id: 'live', type: 'line', source: 'live', layout: round, paint: { 'line-color': '#C2261C', 'line-width': 4 } });
      map.addLayer({ id: 'route-case', type: 'line', source: 'route', layout: round, paint: { 'line-color': '#fff', 'line-width': wide(12, 22) } });
      map.addLayer({ id: 'route', type: 'line', source: 'route', layout: round, paint: { 'line-color': ['case', ['==', ['get', 'main'], 1], '#8B2CF5', '#8A9A91'], 'line-width': wide(['case', ['==', ['get', 'main'], 1], 8, 6], ['case', ['==', ['get', 'main'], 1], 16, 11]) } });
      if (!map.hasImage('turn-head')) map.addImage('turn-head', arrowHead(), { pixelRatio: 2 });
      map.addLayer({ id: 'turn-case', type: 'line', source: 'turn', minzoom: 15, layout: round, paint: { 'line-color': '#2A0A52', 'line-width': wide(9, 13) } });
      map.addLayer({ id: 'turn', type: 'line', source: 'turn', minzoom: 15, layout: round, paint: { 'line-color': '#fff', 'line-width': wide(5, 8) } });
      map.addLayer({ id: 'turn-head', type: 'symbol', source: 'turn', minzoom: 15, filter: ['==', ['geometry-type'], 'Point'], layout: { 'icon-image': 'turn-head', 'icon-rotate': ['get', 'dir'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
      map.addLayer({ id: 'route-ends', type: 'circle', source: 'route-ends', paint: { 'circle-radius': 9, 'circle-color': ['case', ['==', ['get', 'last'], 1], '#6A14D1', '#fff'], 'circle-stroke-color': ['case', ['==', ['get', 'last'], 1], '#fff', '#6A14D1'], 'circle-stroke-width': 3 } });
      map.addLayer({ id: 'stops', type: 'circle', source: 'stops', paint: { 'circle-radius': 9, 'circle-color': '#14211C', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
      map.addLayer({ id: 'clusters', type: 'circle', source: 'pois', filter: ['has', 'point_count'], paint: { 'circle-color': '#14211C', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5, 'circle-radius': ['step', ['get', 'point_count'], 16, 10, 20, 50, 25] } });
      map.addLayer({ id: 'found', type: 'symbol', source: 'found', layout: { 'icon-image': ['get', 'img'], 'icon-allow-overlap': true, ...(text ? { ...font, 'text-field': ['get', 'badge'], 'text-size': 13, 'text-offset': [0, 1.5], 'text-anchor': 'top', 'text-allow-overlap': true } : {}) } as any, paint: text ? halo : {} });
      map.addLayer({ id: 'pois', type: 'symbol', source: 'pois', filter: ['!', ['has', 'point_count']], layout: { 'icon-image': ['get', 'img'], 'icon-allow-overlap': true, 'symbol-sort-key': ['get', 'fav'], ...(text ? { ...font, 'text-field': ['get', 'name'], 'text-size': 12, 'text-offset': [0, 1.7], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 9 } : {}) } as any, paint: text ? halo : {} });
      map.addLayer({ id: 'sel', type: 'symbol', source: 'sel', layout: { 'icon-image': ['get', 'img'], 'icon-allow-overlap': true, ...(text ? { ...font, 'text-field': ['get', 'name'], 'text-size': 14, 'text-offset': [0, 1.9], 'text-anchor': 'top', 'text-optional': true } : {}) } as any, paint: text ? halo : {} });
      if (text) {
        map.addLayer({ id: 'cluster-n', type: 'symbol', source: 'pois', filter: ['has', 'point_count'], layout: { ...font, 'text-field': ['get', 'point_count_abbreviated'], 'text-size': 13, 'text-allow-overlap': true } as any, paint: { 'text-color': '#fff' } });
        map.addLayer({ id: 'stop-n', type: 'symbol', source: 'stops', layout: { ...font, 'text-field': ['get', 'n'], 'text-size': 11, 'text-allow-overlap': true } as any, paint: { 'text-color': '#fff' } });
        map.addLayer({ id: 'via-n', type: 'symbol', source: 'route-ends', layout: { ...font, 'text-field': ['get', 'n'], 'text-size': 11, 'text-allow-overlap': true } as any, paint: { 'text-color': '#6A14D1' } });
      }
      drawPois(); drawLines(); drawLive(); drawTurn(true);
    }
    const iconsReady = loadIcons().catch(() => {});
    map.on('style.load', () => void iconsReady.then(() => { if (ref.current === map) decorate(); }));

    // ---- you, and the replay vehicle ----
    const meEl = document.createElement('div'); meEl.className = 'me';
    const me = new Marker({ element: meEl, rotationAlignment: 'map', pitchAlignment: 'viewport' }); meEl.setAttribute('aria-label', 'Your location');
    const carEl = document.createElement('div'); carEl.className = 'vehicle';
    carEl.innerHTML = '<svg viewBox="0 0 34 34"><circle cx="17" cy="17" r="15" fill="#fff"/><path d="M17 5l9 21-9-5-9 5z" fill="#C2261C"/></svg>';
    const car = new Marker({ element: carEl, rotationAlignment: 'map', pitchAlignment: 'viewport' });
    let placed = false, first = true;
    /** Close at walking pace and before a turn, further out at speed, so that there is always enough road to see. */
    const driveZoom = (v: number, toTurn: number) => Math.max(toTurn < 200 ? 17.4 : 0, 17.8 - 2 * Math.min(1, Math.max(0, (v - 5) / 22)));
    const drawMe = () => {
      const { fix: gps, status } = useLoc.getState(), nav = useNav.getState(), fix = nav.demo ?? gps;
      if (!fix) return;
      const p = nav.progress && nav.progress.offRoute < 30 ? nav.progress.snapped : fix;
      me.setLngLat([p.lon, p.lat]); if (!placed) { me.addTo(map); placed = true; }
      const real = fix.heading !== null && (fix.speed ?? 0) > 1, road = p !== fix ? nav.progress!.bearing : null;
      // The road's own direction is steadier than the receiver's, unless the car clearly goes the other way.
      const turn = road !== null && !(real && Math.abs(((fix.heading! - road + 540) % 360) - 180) > 60) ? road : real ? fix.heading! : null, moving = turn !== null;
      meEl.style.setProperty('--arrow', moving ? 'block' : 'none'); if (moving) me.setRotation(turn!);
      meEl.dataset.stale = status === 'searching' && !nav.demo ? '1' : '0'; meEl.dataset.drive = nav.route && moving ? '1' : '0';
      if (!useUi.getState().follow || useUi.getState().pick) return;
      if (nav.route) map.easeTo({ center: [p.lon, p.lat], zoom: driveZoom(fix.speed ?? 0, nav.progress?.toNext ?? Infinity), bearing: turn ?? map.getBearing(), pitch: 50, padding: { top: map.getContainer().clientHeight * 0.45, bottom: 60, left: 0, right: 0 }, duration: 900, easing: (t) => t });
      else if (first) { first = false; map.jumpTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 14), padding: mapApi.pad() }); }
      else if (!map.isMoving()) map.easeTo({ center: [p.lon, p.lat], padding: mapApi.pad(), duration: 600 });
    };
    let lastReplay = 0;
    const drawCar = () => {
      const { replay, tracks } = useUi.getState(), t = replay && tracks.find((x) => x.id === replay.trackId), s = t && sampleTrack(t.points, replay.t);
      if (!s) { car.remove(); return; }
      car.setLngLat([s.point.lon, s.point.lat]).addTo(map); if (s.heading !== null) car.setRotation(s.heading);
      if (replay.playing && Date.now() - lastReplay > 400 && !map.getBounds().contains([s.point.lon, s.point.lat])) { lastReplay = Date.now(); map.easeTo({ center: [s.point.lon, s.point.lat], duration: 350 }); }
    };

    const offs = [
      useData.subscribe((s, o) => { if (s.poi !== o.poi || s.category !== o.category) drawPois(); }),
      useUi.subscribe((s, o) => {
        if (s.poiId !== o.poiId || s.found !== o.found || s.foundSel !== o.foundSel) drawPois();
        if (s.altsOpen !== o.altsOpen || s.routes !== o.routes || s.tracks !== o.tracks || s.stops !== o.stops)  { drawLines(); drawTurn(); }
        if (s.replay !== o.replay || s.tracks !== o.tracks) drawCar();
        if (s.follow && !o.follow && useNav.getState().route) drawMe();
      }),
      useNav.subscribe((s, o) => { drawTurn(s.route !== o.route); if (s.demo && s.progress !== o.progress) drawMe(); if (s.alts.length !== o.alts.length || s.alts.some((x, i) => x.route !== o.alts[i].route)) drawLines(); if (s.route !== o.route) { drawLines(); if (s.route) drawMe(); if (!s.route) map.easeTo({ pitch: 0, bearing: 0 }); } }),
      useRec.subscribe(drawLive), useLoc.subscribe(() => { if (!useNav.getState().demo) drawMe(); }),
    ];
    drawMe(); // the first position may have arrived before the map did

    // During a drive the map comes back by itself a while after it was last touched, unless something is being looked at.
    let back: ReturnType<typeof setTimeout> | undefined;
    const comeBack = () => { clearTimeout(back); back = setTimeout(() => { const u = useUi.getState(); if (ref.current !== map || !useNav.getState().route || u.follow) return; if (u.routes || u.poiId || u.foundSel || u.navSel || u.pick || u.altsOpen || u.navSearch || u.replay) comeBack(); else ui({ follow: true }); }, 12000); };
    for (const ev of ['dragstart', 'wheel'] as const) map.on(ev, () => { if (useUi.getState().follow) ui({ follow: false }); comeBack(); });
    // Two fingers, too. The map's own movements have no such event behind them.
    for (const ev of ['zoomstart', 'rotatestart', 'pitchstart'] as const) map.on(ev, (e) => { if (!(e as { originalEvent?: Event }).originalEvent || !useNav.getState().route) return; if (useUi.getState().follow) ui({ follow: false }); comeBack(); });
    map.on('moveend', () => { const c = map.getCenter(); try { localStorage.setItem('goto.view', JSON.stringify({ c: [c.lng, c.lat], z: map.getZoom() })); } catch { /* not remembered */ } });
    const hit = (p: { x: number; y: number }, layers: string[]) => { const l = layers.filter((x) => map.getLayer(x)); return l.length ? map.queryRenderedFeatures([[p.x - 8, p.y - 8], [p.x + 8, p.y + 8]], { layers: l }) : []; };
    // Press and hold drops a pin. The tap that ends the hold must not count as a tap.
    let hold: ReturnType<typeof setTimeout> | undefined, heldAt = 0, from = { x: 0, y: 0 };
    const cancel = () => clearTimeout(hold);
    const press = (point: { x: number; y: number }, at: { lat: number; lng: number }) => {
      cancel(); from = point;
      hold = setTimeout(() => { if (!useUi.getState().pick && !useNav.getState().route) { heldAt = Date.now(); void holdPin({ lat: at.lat, lon: at.lng }); } }, 550);
    };
    map.on('touchstart', (e) => (e.originalEvent.touches.length === 1 ? press(e.point, e.lngLat) : cancel()));
    map.on('mousedown', (e) => { if (e.originalEvent.button === 0) press(e.point, e.lngLat); });
    for (const ev of ['touchmove', 'mousemove'] as const) map.on(ev, (e: { point: { x: number; y: number } }) => { if (Math.hypot(e.point.x - from.x, e.point.y - from.y) > 10) cancel(); });
    for (const ev of ['touchend', 'touchcancel', 'mouseup', 'dragstart', 'zoomstart'] as const) map.on(ev, () => { cancel(); if (heldAt) heldAt = Date.now(); });
    map.on('click', (e) => {
      if (Date.now() - heldAt < 400) { heldAt = 0; return; }
      const st = useUi.getState();
      if (st.pick) { st.pick.done({ lat: e.lngLat.lat, lon: e.lngLat.lng }); return; }
      const f = hit(e.point, ['pois', 'found', 'clusters', 'stops', 'route'])[0];
      if (!f) { if (st.poiId || st.foundSel) ui({ poiId: null, foundSel: null, snap: 0 }); return; }
      const at = (f.geometry as any).coordinates;
      if (f.layer.id === 'clusters') void src('pois')!.getClusterExpansionZoom(f.properties.cluster_id).then((z) => map.easeTo({ center: at, zoom: Math.max(z, map.getZoom() + 1) }));
      else if (['pois', 'found'].includes(f.layer.id) && useNav.getState().route && st.section === 'map') ui({ navSel: f.properties.id });
      else if (f.layer.id === 'pois') openPoi(f.properties.id);
      else if (f.layer.id === 'found') ui({ foundSel: f.properties.id, snap: 1 });
      else if (f.layer.id === 'route' && !st.routes && useNav.getState().route) { const old = useNav.getState(), a = old.alts[f.properties.i]; if (a) { const was = old.route; switchTo(a); toast('Route changed', 'ok', { label: 'Undo', run: () => { const b = useNav.getState().alts.find((x) => x.route === was); if (b) switchTo(b); } }); } }
      else if (f.layer.id === 'route' && st.routes) ui({ routes: { ...st.routes, sel: f.properties.i } });
      else if (f.layer.id === 'stops') document.getElementById(`stop-${f.properties.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    map.on('mousemove', (e) => { map.getCanvas().style.cursor = useUi.getState().pick ? 'crosshair' : hit(e.point, ['pois', 'found', 'clusters']).length ? 'pointer' : ''; });
    let complained = 0;
    map.on('error', (e) => { if (navigator.onLine && Date.now() - complained > 60000 && /Map server error|Failed to fetch/.test(e.error?.message ?? '')) { complained = Date.now(); toast('Some map tiles could not be loaded.', 'info'); } });
    const ro = new ResizeObserver(() => map.resize()); ro.observe(el.current!);
    return () => { offs.forEach((f) => f()); ro.disconnect(); mapApi.attach(null); ref.current = null; map.remove(); };
    // The map is created once; theme and provider changes are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let live = true;
    const set = (s: StyleSpecification) => { if (live) ref.current?.setStyle(s, { diff: false }); };
    loadStyle(styleId, dark, googleKey, traffic).then(set).catch((e) => { set(blankStyle(dark)); if (navigator.onLine && live) report(/^Google/.test(e.message) ? e : new Error('The map could not be loaded. Your places still show; try another map in the layers menu.')); });
    return () => { live = false; };
  }, [styleId, dark, googleKey, traffic, online]);

  // Fewer pixels to draw is the largest saving a map can make.
  const saving = usePower((p) => p.saving);
  useEffect(() => { ref.current?.setPixelRatio(saving ? Math.min(devicePixelRatio, 1.25) : devicePixelRatio); }, [saving]);

  // Two elements: MapLibre sets position: relative on its own container.
  return <div className="absolute inset-0" data-testid="map"><div ref={el} className="h-full w-full" /></div>;
}
/** The spot under a long press: shown at once, named as soon as its address is known. */
async function holdPin(p: LatLon) {
  const id = `held:${p.lat},${p.lon}`, pin: Found = { id, ...p, name: 'Selected spot', address: formatCoords(p) };
  navigator.vibrate?.(40);
  ui({ found: [pin], foundTitle: 'Selected spot', foundSel: id, poiId: null, routes: null, snap: 1, follow: false });
  setTimeout(() => mapApi.fly(p), 60); // once the panel has its size, bring the spot out from under it
  const a = await reverse(p).catch(() => null);
  if (a?.address && useUi.getState().found[0]?.id === id) ui({ found: [{ ...pin, ...a, name: a.address.split(',').slice(0, 2).join(',') }] });
}
export const fitVisible = () => { const { poi, category } = useData.getState(), b = bboxOf(Object.values(poi).filter((p) => isVisible(p, category))); if (b) { ui({ follow: false }); mapApi.fit(b); } else toast('No places to show yet.', 'info'); };
export const units = () => settings().units;
