import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fakeValhalla, fakes } from './fakes.ts';

const isFold = () => test.info().project.name === 'fold';
const tab = (p: Page, n: string) => p.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: n });
const expand = async (p: Page) => { if (isFold()) while (await p.getByRole('button', { name: 'Expand panel' }).count()) { await p.getByRole('button', { name: 'Expand panel' }).press('Enter'); await p.waitForTimeout(260); } };
const shot = (p: Page, n: string) => p.screenshot({ path: `test-results/shots/${test.info().project.name}-${n}.png` });
const search = (p: Page) => p.getByRole('textbox', { name: 'Search or paste a map link' });
/** Everything on this device, straight from its database. */
const stored = (p: Page, store: string) => p.evaluate((s) => new Promise<any[]>((ok, no) => { const r = indexedDB.open('goto'); r.onsuccess = () => { const q = r.result.transaction(s).objectStore(s).getAll(); q.onsuccess = () => { r.result.close(); ok(q.result); }; q.onerror = () => no(q.error); }; }), store);
const recs = async (p: Page, type: string) => (await stored(p, 'records')).filter((r) => r.type === type && !r.deleted).map((r) => r.data);

test.beforeEach(async ({ page }) => {
  await fakes(page);
  page.on('pageerror', (e) => { throw e; });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Add place' })).toBeVisible();
  await expect(page.getByLabel('GPS good')).toBeVisible();
});
async function addHere(p: Page, name: string, lat: number, lon: number, folder?: string) {
  await p.context().setGeolocation({ latitude: lat, longitude: lon, accuracy: 5 }); await p.waitForTimeout(150);
  await p.getByRole('button', { name: 'Add place' }).click(); const mine = p.getByRole('button', { name: 'My live location' }); if (await mine.isVisible()) await mine.click();
  const card = p.getByRole('region', { name: 'Place saved' });
  await card.getByRole('button', { name: 'Rename' }).click(); await p.getByLabel('Name', { exact: true }).fill(name); await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(card).toContainText(`Saved: ${name}`);
  if (folder) { await card.getByRole('button', { name: 'Folder' }).click(); await p.getByRole('dialog').getByRole('button', { name: folder, exact: true }).click(); }
  await card.getByRole('button', { name: 'Done' }).click();
}

test('the right layout for this screen', async ({ page }) => {
  await expect(page.getByTestId('map').locator('canvas')).toBeVisible(); expect((await page.getByTestId('map').locator('canvas').boundingBox())!.height).toBeGreaterThan(600); await expect(page.locator('.me')).toBeInViewport();
  for (const s of ['Map', 'Places', 'Trips', 'History', 'Favorites', 'Settings']) await expect(tab(page, s)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (isFold()) await expect(page.getByRole('button', { name: 'Expand panel' })).toBeVisible();
  else {
    const side = page.getByLabel('Side panel', { exact: true }), sep = page.getByRole('separator'), w = async () => (await side.boundingBox())!.width / 832;
    expect(await w()).toBeCloseTo(0.3, 1);
    const b = (await sep.boundingBox())!; await page.mouse.move(b.x + 4, 300); await page.mouse.down(); await page.mouse.move(700, 300, { steps: 5 }); await page.mouse.up();
    expect(await w()).toBeCloseTo(0.4, 1);
    await page.reload(); await expect(side).toBeVisible(); expect(await w()).toBeCloseTo(0.4, 1);
    await page.setViewportSize({ width: 411, height: 960 }); await expect(page.getByRole('button', { name: 'Expand panel' })).toBeVisible(); // folding the phone
  }
  await shot(page, 'map');
});

test('one touch saves the place, even offline', async ({ page, context }) => {
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Add place' }).click();
  await expect(page.getByRole('region', { name: 'Place saved' })).toContainText('Important Location');
  await shot(page, 'saved');
  const [p] = await recs(page, 'poi'); expect(p).toMatchObject({ name: 'Important Location', lat: 8.5241, lon: 76.9366, accuracy: 6, source: 'gps' });
  await context.setOffline(false); await page.reload(); await tab(page, 'Places').click();
  await expect(page.getByRole('treeitem', { name: 'Uncategorized' })).toContainText('Important Location');
});

test('duplicates are offered a merge', async ({ page }) => {
  await addHere(page, 'Tea stall', 8.5, 76.9);
  await page.context().setGeolocation({ latitude: 8.5001, longitude: 76.9, accuracy: 5 }); await page.waitForTimeout(150);
  await page.getByRole('button', { name: 'Add place' }).click();
  await expect(page.getByText(/You already have Tea stall, 11 m/)).toBeVisible();
  await page.getByRole('button', { name: 'Merge them' }).click(); await expect(page.getByText('Merged into Tea stall')).toBeVisible();
  expect(await recs(page, 'poi')).toHaveLength(1);
});

test('coordinates and map links become places', async ({ page }) => {
  const paste = async (t: string) => { await search(page).fill(t); await search(page).press('Enter'); };
  const store = async (name: string) => { await expect(page.getByRole('heading', { name })).toBeVisible(); await page.getByRole('button', { name: 'Save place' }).click(); await page.getByRole('dialog').getByRole('button', { name: /No folder/ }).click(); await expect(page.getByText(/^Saved /).first()).toBeVisible(); await page.getByRole('button', { name: 'Back', exact: true }).click(); };
  await paste('10.0889, 77.0595'); await store('MG Road, Thiruvananthapuram');
  await paste('https://www.google.com/maps/place/Burj+Khalifa/@25.19,55.27,17z/data=!3d25.197197!4d55.274376'); await store('Burj Khalifa');
  await paste('https://maps.app.goo.gl/x'); await expect(page.getByText(/Sign in first/)).toBeVisible();
  expect((await recs(page, 'poi')).map((p) => p.lat).sort()).toEqual([10.0889, 25.197197]);
});

test('sharing into GoTo, also while driving, and Google photos on request', async ({ page }) => {
  await page.goto('/?' + new URLSearchParams({ title: 'Temple view | Travel blog', url: 'https://www.example.com/temple' })); await expect(page.getByRole('heading', { name: 'Temple view' })).toBeVisible(); // a web page about a place
  await page.goto('/?' + new URLSearchParams({ text: 'Shared Beach\nhttps://maps.google.com/?q=8.5300,76.9400' })); await expect(page.getByRole('heading', { name: 'Shared Beach' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Choose a route' })).toBeVisible(); await page.waitForTimeout(500); await shot(page, 'shared');
  await expect(page.getByRole('region', { name: 'Photos from the web' })).toContainText('close by');
  await tab(page, 'Settings').click(); await page.getByRole('switch', { name: /Google information/ }).click(); await expect(page.getByText('Add your Google Maps key first.')).toBeVisible();
  await page.getByRole('textbox', { name: 'Google Maps key' }).fill('k'); await page.getByRole('button', { name: 'Save Google Maps key' }).click(); await page.getByRole('switch', { name: /Google information/ }).click(); await tab(page, 'Map').click();
  await page.goto('/?' + new URLSearchParams({ text: 'Shared Beach\nhttps://maps.google.com/?q=8.5300,76.9400' })); const ph = page.getByRole('region', { name: 'Photos from the web' }); await expect(ph.getByRole('button', { name: 'Photo 1 of 3' })).toBeVisible(); await ph.getByRole('button', { name: 'Photo 1 of 3' }).click(); await expect(page.getByRole('dialog')).toContainText('Photo: Asha, Google Maps'); await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Choose a route' }).click(); await page.getByRole('button', { name: 'Start navigation' }).click();
  await page.evaluate(() => (window as any).__share('Lunch place\nhttps://maps.google.com/?q=9.9000,76.3000')); // 150 km away
  const near = page.getByRole('region', { name: 'Nearby places' }); await expect(near).toContainText('Lunch place'); await near.getByRole('button', { name: 'Go here' }).click(); await expect(page.getByText('Now going to Lunch place')).toBeVisible();
});

test('folders, sorting, drag and drop, and confirmed deletes', async ({ page }) => {
  await addHere(page, 'Far Hotel', 8.70, 76.9366, 'Hotels'); await addHere(page, 'Near Hotel', 8.53, 76.9366, 'Hotels'); await addHere(page, 'Loose', 8.55, 76.9366);
  await page.context().setGeolocation({ latitude: 8.52, longitude: 76.9366, accuracy: 5 });
  await tab(page, 'Places').click(); await expand(page);
  const hotels = page.getByRole('treeitem', { name: 'Hotels' }); await hotels.getByRole('button', { name: /^Hotels/ }).click();
  const names = async () => (await hotels.getByRole('group').innerText()).match(/Far Hotel|Near Hotel|Loose/g);
  await expect.poll(names).toEqual(['Near Hotel', 'Far Hotel']);
  await expect(hotels).toContainText('1.1 km');
  await page.context().setGeolocation({ latitude: 8.72, longitude: 76.9366, accuracy: 5 }); await expect.poll(names).toEqual(['Far Hotel', 'Near Hotel']); // the list follows you
  await page.getByRole('button', { name: 'Nearest first' }).click(); await page.getByRole('radio', { name: 'Nearest by road' }).click(); await page.getByRole('button', { name: 'Done' }).click();
  await expect(hotels).toContainText('by road');
  await page.getByRole('button', { name: 'Move Loose' }).scrollIntoViewIfNeeded();
  const h = (await page.getByRole('button', { name: 'Move Loose' }).boundingBox())!, t = (await hotels.getByRole('button', { name: /^Hotels/ }).boundingBox())!;
  await page.mouse.move(h.x + 10, h.y + 10); await page.mouse.down(); await page.mouse.move(h.x, h.y - 20, { steps: 4 }); await page.mouse.move(t.x + 60, Math.max(t.y, 200) + 24, { steps: 12 }); await page.waitForTimeout(400);
  const now = (await hotels.getByRole('button', { name: /^Hotels/ }).boundingBox())!; await page.mouse.move(now.x + 60, now.y + 24, { steps: 4 }); await page.mouse.up(); // the list may have scrolled under the finger
  await expect(page.getByText('Moved to Hotels')).toBeVisible(); await expect(hotels.getByRole('group')).toContainText('Loose');
  await shot(page, 'places');
  await page.getByRole('button', { name: 'New folder' }).click(); await page.getByLabel('Name', { exact: true }).fill('Kerala'); await page.getByRole('button', { name: 'Create folder' }).click(); await expect(page.getByRole('treeitem', { name: 'Kerala' })).toBeVisible();
  await page.getByRole('button', { name: 'Select several' }).click(); await hotels.getByRole('button', { name: /Far Hotel/ }).click(); await hotels.getByRole('button', { name: /Near Hotel/ }).click();
  await page.getByRole('button', { name: 'Move selected' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Kerala', exact: true }).click(); await expect(page.getByText('Moved 2 places')).toBeVisible();
  await page.getByRole('button', { name: 'Edit or move folder Kerala' }).click(); await page.getByRole('button', { name: 'Delete', exact: true }).click(); await expect(page.getByText(/2 places inside are kept/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click(); expect((await recs(page, 'category')).some((c) => c.name === 'Kerala')).toBe(true);
  expect(await recs(page, 'poi')).toHaveLength(3);
});

test('search a country, explore an area and save the results', async ({ page }) => {
  await search(page).fill('Switzerland'); await page.getByRole('button', { name: /Switzerland/ }).first().click();
  await expect(page.getByRole('button', { name: 'Explore here' })).toBeVisible(); await page.getByRole('button', { name: 'Back to results' }).click();
  await page.getByRole('button', { name: 'Go to my location' }).click(); await page.waitForTimeout(800);
  await search(page).click(); await page.getByRole('search').locator('..').getByRole('button', { name: 'Hotels', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Hotels' })).toBeVisible(); await expect(page.getByRole('button', { name: /Hotel Two/ })).toBeVisible();
  await page.getByRole('button', { name: 'Save all' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Hotels' }).click(); await expect(page.getByText('Saved 2 places')).toBeVisible();
  expect((await recs(page, 'poi')).map((p) => p.name).sort()).toEqual(['Hotel One', 'Hotel Two']);
});

/** Drives through the points, one reading every `ms` of page time. */
async function drive(p: Page, pts: [number, number][], ms = 60) { for (const [lat, lon] of pts) { await p.context().setGeolocation({ latitude: lat, longitude: lon, accuracy: 5 }); await p.waitForTimeout(ms); } }

test('Drive me: route, turn-by-turn, rerouting, arrival and a recorded journey', async ({ page }) => {
  await addHere(page, 'Airport', 8.54, 76.95); await page.context().setGeolocation({ latitude: 8.5241, longitude: 76.9366, accuracy: 5 });
  await tab(page, 'Places').click(); await page.getByRole('button', { name: /^Airport/ }).first().click();
  await expect(page.getByText('8.540000, 76.950000')).toBeVisible(); await shot(page, 'place');
  await page.getByRole('button', { name: 'Choose a route' }).click();
  await expect(page.getByRole('radio', { name: /NH 66/ })).toBeVisible(); await page.waitForTimeout(900); await shot(page, 'route');
  await page.getByRole('button', { name: 'Start navigation' }).click();
  const bar = page.getByRole('region', { name: 'Navigation' });
  await expect(bar).toContainText('Turn right onto Airport Road'); await expect(bar).toContainText('––'); // no speed from this receiver, so none is shown
  await drive(page, [[8.526, 76.9366], [8.53, 76.9366], [8.5395, 76.9366]]); await expect(bar).toContainText(/\d\d m/); await page.waitForTimeout(900); await shot(page, 'driving');
  const rerouted = page.waitForRequest(/route\/v1\/driving\/76\.936600,8\.54/); // missed the turn and kept going: a new route from where we are now
  await drive(page, Array.from({ length: 5 }, (_, i) => [8.545 + i * 0.0002, 76.9366]), 200); await rerouted; await expect(bar).not.toContainText('Off the route'); await expect(bar).toContainText('Turn right onto Airport Road');
  await drive(page, [[8.541, 76.9366], [8.54, 76.938]], 200); await expect(bar).toContainText('Arrive at your destination');
  await drive(page, [[8.5402, 76.9495], [8.54, 76.95]]); await expect(bar).toContainText('You have arrived at Airport');
  await page.getByRole('button', { name: 'Stop', exact: true }).click(); await expect(bar).toBeHidden(); await expect(page.getByText(/Your journey is still being recorded/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Recording' })).toBeVisible();
  expect((await stored(page, 'points')).length).toBeGreaterThan(8); expect((await recs(page, 'nav'))[0]).toMatchObject({ name: 'Airport', arrived: true });
});

test('spoken directions, driving back along the route, and a map that follows again', async ({ page }) => {
  await addHere(page, 'Airport', 8.54, 76.95); await page.context().setGeolocation({ latitude: 8.5241, longitude: 76.9366, accuracy: 5 }); await page.waitForTimeout(200);
  await page.evaluate(() => { const w = window as any; w.said = []; speechSynthesis.speak = (u) => { w.said.push(u.text); }; });
  const said = () => page.evaluate(() => (window as any).said as string[]);
  await tab(page, 'Places').click(); await page.getByRole('button', { name: /^Airport/ }).first().click(); await page.getByRole('button', { name: 'Drive me' }).click();
  const bar = page.getByRole('region', { name: 'Navigation' }); await expect(bar).toContainText('Turn right onto Airport Road');
  await expect.poll(async () => (await said())[0]).toMatch(/^.+\. Continue for 1\.\d kilometres, then turn right onto Airport Road$/);
  const box = (await page.getByTestId('map').boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height * 0.5;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 90, y + 40, { steps: 6 }); await page.mouse.up();
  const mine = page.getByRole('button', { name: 'Go to my location' }); await expect(mine).toHaveAttribute('aria-pressed', 'false'); await expect(mine).toHaveAttribute('aria-pressed', 'true', { timeout: 20000 });
  await drive(page, [[8.53, 76.9366], [8.538, 76.9366], [8.5397, 76.9366]], 200);
  const all = await said(); expect(all.slice(1, 3)).toEqual([expect.stringMatching(/^In 2\d\d metres, turn right onto Airport Road$/), expect.stringMatching(/^Turn right onto Airport Road/)]);
  const again = page.waitForRequest(/\/route/); await drive(page, Array.from({ length: 6 }, (_, i) => [8.536 - i * 0.0003, 76.9366] as [number, number]), 200); await again;
  await expect.poll(async () => (await said()).some((t) => t.startsWith('New route.'))).toBe(true);
});

test('trying the turns out at home: a preview that leaves nothing behind', async ({ page }) => {
  await addHere(page, 'Airport', 8.54, 76.95); await page.context().setGeolocation({ latitude: 8.5241, longitude: 76.9366, accuracy: 5 }); await page.waitForTimeout(200);
  await page.evaluate(() => { const w = window as any; w.said = []; speechSynthesis.speak = (u) => { w.said.push(u.text); }; });
  await tab(page, 'Places').click(); await page.getByRole('button', { name: /^Airport/ }).first().click(); await page.getByRole('button', { name: 'Choose a route' }).click();
  await expect(page.getByRole('radio', { name: /NH 66/ })).toBeVisible(); await expand(page); await page.getByRole('button', { name: 'Preview the turns' }).click();
  const bar = page.getByRole('region', { name: 'Navigation' }); await expect(bar).toContainText('Preview only, you are not moving'); await expect(bar).toContainText('47');
  await expect(bar).toContainText(/3\d\d m\s*Turn right onto Airport Road/, { timeout: 15000 }); await expect(bar).toContainText('Then');
  if (!isFold()) { const turns = page.getByRole('region', { name: 'Next turns' }); await expect(turns).toContainText('Turn right onto Airport Road'); await expect(turns).toContainText('Arrive'); }
  await expect.poll(() => page.evaluate(() => (window as any).__map.getZoom()), { timeout: 20000 }).toBeGreaterThan(17); await expect(bar).toContainText(/^\s*\d\d m/, { timeout: 30000 }); await page.waitForTimeout(500); await shot(page, 'preview');
  await expect(bar).toContainText('Arrive at your destination', { timeout: 20000 });
  await page.getByRole('button', { name: 'End preview' }).click(); await expect(bar).toBeHidden(); await expect(page.getByRole('button', { name: 'Start navigation' })).toBeVisible();
  expect(await recs(page, 'nav')).toHaveLength(0); expect((await page.evaluate(() => (window as any).said as string[]))[0]).toMatch(/^This is a preview\. Continue for/);
  // from a drive, and back to it
  await page.getByRole('button', { name: 'Start navigation' }).click(); await expect(bar).toContainText(/GPS (good|weak)|Finding GPS/);
  if (!isFold()) { await page.getByRole('button', { name: 'Preview', exact: true }).click(); await expect(bar).toContainText('Preview only'); await page.getByRole('button', { name: 'End preview' }).click(); await expect(bar).toContainText(/GPS (good|weak)|Finding GPS/); await drive(page, [[8.53, 76.9366]], 200); await expect(bar).toContainText('1.1 km'); }
});

const gpx = () => { // 26 December: 6 km, a 20 minute stop at the hotel, 3 km more
  let t = Date.parse('2026-12-20T04:00:00Z'), lat = 8.5, s = ''; const add = (sec: number) => { s += `<trkpt lat="${lat.toFixed(6)}" lon="76.9"><time>${new Date(t).toISOString()}</time></trkpt>`; t += sec * 1000; };
  for (let i = 0; i < 300; i++) { add(1); lat += 0.00018; } for (let i = 0; i < 40; i++) add(30); for (let i = 0; i < 150; i++) { add(1); lat += 0.00018; } add(1);
  return `<gpx><trk><name>Morning drive</name><trkseg>${s}</trkseg></trk></gpx>`;
};
async function importGpx(page: Page) {
  await tab(page, 'Settings').click(); await page.getByRole('button', { name: 'Import GPX, KML, GeoJSON or CSV' }).click();
  await page.locator('dialog input[type=file]').setInputFiles({ name: 'day.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx()) }); await expect(page.getByText('Imported 1 journey.')).toBeVisible();
  await tab(page, 'History').click(); await page.getByLabel('Month', { exact: true }).selectOption('12'); await page.getByLabel('Year', { exact: true }).selectOption('2026');
}

test('history: calendar, stops, previous visits, replay, range and statistics', async ({ page }) => {
  await importGpx(page); await expand(page); await page.getByRole('button', { name: /20 December, 1 journey/ }).click();
  const j = page.getByRole('region', { name: /^Journey at/ }); await expect(j).toContainText(/9\.0 km/); await expect(j).toContainText(/\d – \d+:\d\d [AP]M/); await expect(j).toContainText('20 Dec, 20 min');
  await expect(j).toContainText('MG Road', { timeout: 10000 }); await shot(page, 'history');
  await j.getByRole('button', { name: /^Stop 1, / }).click(); await j.getByRole('button', { name: 'Rename stop' }).first().click(); await page.getByLabel('Name', { exact: true }).fill('Hotel XYZ'); await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await j.getByRole('button', { name: 'Save stop as a place' }).first().click(); await expect(j.getByRole('button', { name: 'Open' })).toBeVisible(); await shot(page, 'history-open');
  await j.getByRole('button', { name: 'Play this journey' }).click(); const r = page.getByRole('region', { name: 'Journey replay' }); const before = await r.innerText(); await page.waitForTimeout(500); expect(await r.innerText()).not.toBe(before);
  await r.getByRole('radio', { name: '10x' }).click(); await r.getByRole('button', { name: 'Pause' }).click(); await r.getByRole('slider').fill(String(Date.parse('2026-12-20T04:10:00Z'))); await expect(r).toContainText('Stopped at Hotel XYZ'); await shot(page, 'replay');
  await r.getByRole('button', { name: 'Close replay' }).click();
  await page.getByRole('tab', { name: 'Where have I been?' }).click(); await expand(page); await page.getByLabel('From').fill('2026-12-01'); await page.getByLabel('To', { exact: true }).fill('2026-12-26'); const day = page.getByRole('checkbox', { name: /20 December/ }); await expect(day).toBeChecked(); await expect(j).toBeVisible(); await day.uncheck(); await expect(j).toBeHidden(); await day.check();
  await page.getByRole('button', { name: 'Travel statistics' }).click(); await expect(page.getByText('Days travelling')).toBeVisible(); await expect(page.getByRole('region', { name: 'Travel statistics' })).toContainText('9.0 km'); await shot(page, 'stats'); await page.getByRole('button', { name: 'Back to the map' }).click();
  await tab(page, 'Places').click(); await page.getByRole('button', { name: /^Hotel XYZ/ }).click(); await expand(page); await expect(page.getByText(/stayed 20 min/)).toBeVisible();
  const [t] = await recs(page, 'track'); expect((await stored(page, 'points')).length).toBe(t.pointCount);
});

test('trips: plan, best order, export', async ({ page }) => {
  await addHere(page, 'C', 8.7, 76.9366); await addHere(page, 'B', 8.6, 76.9366); await addHere(page, 'A', 8.53, 76.9366);
  await tab(page, 'Trips').click(); await page.getByRole('button', { name: 'New trip' }).click(); await page.getByLabel('Name', { exact: true }).fill('Coast road'); await page.getByRole('button', { name: 'Create trip' }).click();
  for (const n of ['A', 'C', 'B']) { await page.getByRole('button', { name: 'Add stop' }).click(); await page.getByRole('dialog').getByRole('button', { name: n, exact: true }).click(); }
  await page.getByRole('button', { name: 'Best order' }).click(); await expect(page.getByText(/Reordered by driving time/)).toBeVisible(); await expect(page.getByText(/of driving$/)).toBeVisible();
  expect((await recs(page, 'trip'))[0].stops.map((s: any) => s.name)).toEqual(['A', 'B', 'C']); await page.waitForTimeout(800); await shot(page, 'trip');
  await page.getByRole('button', { name: 'Share or export' }).click(); const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'GPX file' }).click()]);
  expect(readFileSync((await d.path())!, 'utf8').match(/<rtept/g)).toHaveLength(3);
});

test('sync: offline work reaches a second device, and a deleted journey is erased', async ({ page, browser }) => {
  const user = test.info().project.name, login = async (p: Page) => { await tab(p, 'Settings').click(); await p.getByLabel('Username').fill(user); await p.getByLabel('Password').fill('test-password'); await p.getByRole('button', { name: 'Sign in' }).click(); await expect(p.getByText('Everything is uploaded.')).toBeVisible({ timeout: 20000 }); };
  await page.context().setOffline(true); await page.getByRole('button', { name: 'Add place' }).click(); await page.context().setOffline(false);
  const card = page.getByRole('region', { name: 'Place saved' }); await card.locator('input[type=file]').setInputFiles('public/icon-192.png'); await expect(page.getByText('Photo added')).toBeVisible(); await card.getByRole('button', { name: 'Done' }).click();
  await importGpx(page); await login(page); await shot(page, 'settings');
  const ctx = await browser.newContext({ ...test.info().project.use, storageState: undefined }), two = await ctx.newPage(); await fakes(two); await two.goto('/'); await login(two);
  await tab(two, 'History').click(); await two.getByLabel('Month', { exact: true }).selectOption('12'); await two.getByLabel('Year', { exact: true }).selectOption('2026'); await expand(two); await two.getByRole('button', { name: /20 December, 1/ }).click(); await expect(two.getByRole('region', { name: /^Journey at/ })).toBeVisible();
  await expect.poll(async () => (await stored(two, 'points')).length).toBe((await stored(page, 'points')).length); // every point, fetched on demand
  await tab(two, 'Places').click(); await two.getByRole('button', { name: /^Important Location/ }).click(); await expand(two); await expect(two.getByRole('button', { name: 'Open photo' })).toBeVisible();
  await tab(two, 'History').click(); await two.getByLabel('Month', { exact: true }).selectOption('12'); await two.getByLabel('Year', { exact: true }).selectOption('2026'); await expand(two); await two.getByRole('button', { name: /20 December, 1/ }).click(); await two.getByRole('button', { name: 'Delete this journey' }).click(); await two.getByRole('button', { name: 'Delete journey' }).click(); await expect(two.getByText('Journey deleted')).toBeVisible();
  await expect.poll(async () => { await tab(page, 'Settings').click(); await page.getByRole('button', { name: 'Sync now' }).click().catch(() => {}); return (await stored(page, 'points')).length; }, { timeout: 15000, intervals: [1500] }).toBe(0);
  await ctx.close();
});

test('backup and restore', async ({ page }) => {
  await importGpx(page); await addHere(page, 'Keep me', 8.4, 76.8); await tab(page, 'Settings').click();
  const n = (await stored(page, 'points')).length, [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Back up everything to a file' }).click()]), file = readFileSync((await d.path())!);
  await page.getByRole('button', { name: 'Remove data from this device' }).click(); await expect(page.getByText(/have NOT been uploaded/)).toBeVisible(); await page.getByRole('button', { name: 'Remove from this device' }).click(); await expect(page.getByText('Removed from this device')).toBeVisible(); expect(await stored(page, 'points')).toHaveLength(0);
  await page.locator('input[accept*=".json"]').first().setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: file }); await expect(page.getByText(/Restored \d+ items and 1 recorded/)).toBeVisible();
  expect(await stored(page, 'points')).toHaveLength(n); expect((await recs(page, 'poi'))[0].name).toBe('Keep me');
});

test('dark theme and a phone held sideways', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' }); await addHere(page, 'Viewpoint', 8.53, 76.94, 'Tourist Attractions'); await tab(page, 'Places').click(); await page.getByRole('button', { name: /^Viewpoint/ }).or(page.getByRole('treeitem', { name: 'Tourist Attractions' }).getByRole('button', { name: /^Tourist/ })).first().click(); await page.waitForTimeout(500); await shot(page, 'dark');
  await page.setViewportSize({ width: 960, height: 411 }); await page.waitForTimeout(500); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true); await shot(page, 'sideways');
});

test('without any map service the app still works', async ({ page }) => {
  await page.evaluate(() => caches.delete('goto-map-v1')); await page.unrouteAll(); await fakes(page, { down: true }); await page.reload();
  await expect(page.getByText(/map could not be loaded/)).toBeVisible(); await addHere(page, 'Still works', 8.5, 76.9); expect(await recs(page, 'poi')).toHaveLength(1);
});

test('the keyboard opening never closes what you are typing in', async ({ page }) => {
  const size = page.viewportSize()!, keyboard = (up: boolean) => page.setViewportSize({ width: size.width, height: up ? size.height - 330 : size.height });
  await tab(page, 'Settings').click();
  const key = page.getByRole('textbox', { name: 'Google Maps key' }); await key.click(); await keyboard(true); await page.waitForTimeout(300);
  await expect(key).toBeFocused(); await page.keyboard.type('my-key'); await expect(key).toHaveValue('my-key');
  await page.getByRole('button', { name: 'Save Google Maps key' }).click(); await expect(page.getByText('Google Maps key saved')).toBeVisible(); await keyboard(false);
  expect((await recs(page, 'settings'))[0].keys.google).toBe('my-key');
  await page.getByLabel('Username').click(); await keyboard(true); await page.waitForTimeout(300); await page.keyboard.type('anwar'); await expect(page.getByLabel('Username')).toHaveValue('anwar'); await keyboard(false);
  await key.fill('second-key'); await tab(page, 'Map').click(); await expect.poll(async () => (await recs(page, 'settings'))[0].keys.google).toBe('second-key'); // leaving without pressing Save keeps it too
  await tab(page, 'Trips').click(); await page.getByRole('button', { name: 'New trip' }).click(); await page.getByLabel('Name', { exact: true }).click(); await keyboard(true); await page.waitForTimeout(300); await page.keyboard.type('Goa'); await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Goa');
});

test('the side panel minimizes and comes back', async ({ page }) => {
  test.skip(isFold(), 'the folded screen has a bottom sheet instead');
  await addHere(page, 'Harbour', 8.53, 76.94); const side = page.getByLabel('Side panel', { exact: true }), map = async () => (await page.getByTestId('map').boundingBox())!.width;
  await page.getByRole('button', { name: 'Minimize side panel' }).click(); await expect(side).toBeHidden(); expect(await map()).toBe(832); await page.waitForTimeout(400); await shot(page, 'minimized');
  await page.reload(); await expect(page.getByRole('button', { name: 'Open side panel' })).toBeVisible(); await expect(side).toBeHidden(); // remembered
  await page.getByRole('button', { name: 'Open side panel' }).click(); await expect(side).toBeVisible(); await page.waitForTimeout(400); await shot(page, 'open');
  await page.getByRole('button', { name: /^Harbour/ }).click(); await page.getByRole('button', { name: 'Minimize side panel' }).click(); await expect(side).toBeHidden(); // also while a place is open
  await tab(page, 'Trips').click(); await expect(side).toBeVisible();
  const b = (await page.getByRole('separator').boundingBox())!; await page.mouse.move(b.x + 4, 150); await page.mouse.down(); await page.mouse.move(30, 150, { steps: 6 }); await page.mouse.up(); await expect(side).toBeHidden(); // dragged shut
});

test('press and hold on the map, GoTo, stop and resume', async ({ page }) => {
  const m = (await page.getByTestId('map').boundingBox())!, x = m.x + m.width * 0.7, y = m.y + m.height * 0.35;
  await page.waitForTimeout(800); await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up();
  await expect(page.getByRole('heading', { name: 'MG Road, Thiruvananthapuram' })).toBeVisible(); await page.waitForTimeout(800); await shot(page, 'hold');
  await page.getByRole('button', { name: 'Choose a route' }).click(); await page.getByRole('button', { name: 'Start navigation' }).click();
  const bar = page.getByRole('region', { name: 'Navigation' }); await expect(bar).toBeVisible(); await page.waitForTimeout(900); await shot(page, 'stop');
  await page.getByRole('button', { name: 'Stop', exact: true }).click(); await expect(bar).toBeHidden(); await page.getByRole('button', { name: 'Resume' }).click(); await expect(bar).toBeVisible();
  await page.getByRole('button', { name: 'Stop', exact: true }).click(); await expect(bar).toBeHidden();
  await page.waitForTimeout(800); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 80, y + 40, { steps: 8 }); await page.waitForTimeout(700); await page.mouse.up(); await expect(page.getByRole('button', { name: 'Choose a route' })).toBeHidden(); // dragging the map is not a hold
  await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up(); await page.getByRole('button', { name: 'Save place' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Hotels', exact: true }).click(); await expect(page.getByText(/^Saved /)).toBeVisible();
  expect((await recs(page, 'poi'))[0]).toMatchObject({ source: 'map' });
});

test('places coming up while driving, and switching to one', async ({ page }) => {
  await addHere(page, 'Palkulangara Temple Road', 8.532, 76.9372, 'Tourist Attractions'); await addHere(page, 'Tea stall', 8.528, 76.9369, 'Restaurants'); await addHere(page, 'Airport', 8.54, 76.95);
  await page.context().setGeolocation({ latitude: 8.5241, longitude: 76.9366, accuracy: 5 });
  if (!isFold()) await page.setViewportSize({ width: 749, height: 800 });
  await tab(page, 'Places').click(); await page.waitForTimeout(300); await shot(page, 'list'); await search(page).fill('Palkul'); await page.getByRole('button', { name: /^Palkulangara/ }).first().click(); await page.waitForTimeout(700); await shot(page, 'detail');
  if (!isFold()) { // nothing in the drawer may be cut off, at the default width or the narrowest
    for (const w of [30, 20]) { await page.evaluate((v) => { localStorage.setItem('goto.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('goto.prefs')!), panel: v })); }, w); await page.reload(); await search(page).fill('Palkul'); await page.getByRole('button', { name: /^Palkulangara/ }).first().click(); await expect(page.getByText(/^8\.532000/)).toBeVisible();
      expect(await page.getByLabel('Side panel', { exact: true }).evaluate((n) => [...n.querySelectorAll('button,dd,h2,p')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow !== 'ellipsis').map((e) => e.textContent))).toEqual([]); }
    await page.evaluate(() => localStorage.setItem('goto.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('goto.prefs')!), panel: 30 }))); await page.reload(); await expect(page.getByLabel('GPS good')).toBeVisible();
  }
  await search(page).fill('Airport'); await page.getByRole('button', { name: /^Airport/ }).first().click(); await page.getByRole('button', { name: 'Choose a route' }).click(); await page.getByRole('button', { name: 'Start navigation' }).click();
  const near = page.getByRole('region', { name: 'Nearby places' }), order = async () => (await near.innerText()).match(/Tea stall|Palkulangara/g);
  await expect.poll(order).toEqual(['Tea stall', 'Palkulangara']); await expect(near).toContainText('470 m'); await expect(near).not.toContainText('Airport m'); await page.waitForTimeout(900); await shot(page, 'nearby');
  await drive(page, [[8.526, 76.9366], [8.5275, 76.9366], [8.5295, 76.9366]], 250); await expect.poll(order).toEqual(['Palkulangara', 'Tea stall']); // the stall is behind us now
  await near.getByRole('button', { name: /Palkulangara/ }).click(); await page.waitForTimeout(200); await shot(page, 'switch'); await near.getByRole('button', { name: 'Add stop' }).click(); await expect(page.getByText(/added as a stop/)).toBeVisible();
  await page.getByRole('button', { name: 'Remove', exact: true }).click(); await expect.poll(order).toContain('Palkulangara');
  await near.getByRole('button', { name: /Palkulangara/ }).click(); await near.getByRole('button', { name: 'Go here' }).click(); await expect(page.getByText('Now going to Palkulangara Temple Road')).toBeVisible();
  expect((await recs(page, 'nav')).map((n) => n.name).sort()).toEqual(['Airport', 'Palkulangara Temple Road']);
  await near.getByLabel('Places to show').selectOption('hotel'); await expect(near).toContainText('Hotel One');
});

test('search in the left panel, with photos', async ({ page }) => {
  await tab(page, 'Places').click(); await page.getByRole('searchbox', { name: 'Search my places and the map' }).fill('Temple');
  const map = page.getByRole('region', { name: 'On the map' }); await map.getByRole('button', { name: /Attukal Temple/ }).click();
  const photos = page.getByRole('region', { name: 'Photos from the web' }); await expect(photos.getByRole('button', { name: 'Photo 1 of 2' })).toBeVisible(); await expect(photos).toContainText('Taken close by'); await page.waitForTimeout(500); await expand(page); await shot(page, 'photos');
  await photos.getByRole('button', { name: 'Photo 1 of 2' }).click(); const d = page.getByRole('dialog'); await expect(d).toContainText('Photo: Ebin Sam, CC BY 2.0'); await d.getByRole('button', { name: 'Next photo' }).click(); await page.waitForTimeout(200); await shot(page, 'photo'); await d.getByRole('button', { name: 'Close' }).click();
  expect(await page.evaluate(() => (window as any).__bad)).toBeUndefined(); // text from the web never runs as code
  await page.getByRole('button', { name: 'Back to results' }).click(); await expect(page.getByRole('button', { name: /Temple Junction/ })).toBeVisible(); // the other results are still there
});

test('searching while driving', async ({ page }) => {
  await addHere(page, 'Airport', 8.54, 76.95); await page.context().setGeolocation({ latitude: 8.5241, longitude: 76.9366, accuracy: 5 }); if (!isFold()) await page.setViewportSize({ width: 749, height: 800 });
  await search(page).fill('Airport'); await page.getByRole('button', { name: /^Airport/ }).first().click(); await page.getByRole('button', { name: 'Choose a route' }).click(); await page.getByRole('button', { name: 'Start navigation' }).click();
  const near = page.getByRole('region', { name: 'Nearby places' }); await page.getByRole('button', { name: 'Search for a place' }).click(); await expect(near.getByLabel('Search for a place to go')).toBeFocused();
  await near.getByLabel('Search for a place to go').fill('Temple'); await near.getByRole('button', { name: /Temple Junction/ }).click(); await expect(near.getByRole('button', { name: 'Go here' })).toBeVisible(); await near.getByRole('button', { name: 'View photos' }).click(); await expect(near.getByRole('button', { name: 'Photo 2 of 2' })).toBeVisible(); await page.waitForTimeout(700); await shot(page, 'drivesearch');
  await near.getByRole('button', { name: 'Clear search' }).click(); await near.getByLabel('Places to show').selectOption('hotel'); await expect(near).toContainText('Hotel One'); // back to browsing by kind
  await near.getByLabel('Search for a place to go').fill('8.53, 76.94'); await near.getByRole('button', { name: /Selected spot/ }).click(); await near.getByRole('button', { name: 'Go here' }).click(); await expect(page.getByText('Now going to Selected spot')).toBeVisible();
});

test('choosing a route: up to three, by speed, width of road and tolls, also during a drive', async ({ page }) => {
  const asked = await fakeValhalla(page); if (!isFold()) await page.setViewportSize({ width: 749, height: 800 });
  await addHere(page, 'Airport', 8.6, 76.95); await page.context().setGeolocation({ latitude: 8.5241, longitude: 76.9366, accuracy: 5 });
  await page.getByRole('button', { name: 'Search for a place' }).click(); await expect(page.locator('input:focus')).toHaveAttribute('data-search', isFold() ? 'map' : 'panel'); await page.keyboard.type('Airport');
  await page.getByRole('button', { name: /^Airport/ }).first().click(); await page.getByRole('button', { name: 'Choose a route' }).click();
  const list = page.getByRole('radiogroup', { name: 'Routes' }), one = list.getByRole('radio').first(); await expect(list.getByRole('radio')).toHaveCount(3);
  await expect(one).toContainText('Toll Bypass'); await expect(one).toContainText(', tolls'); await expect(one).toBeChecked(); await expect(one).toContainText('95% main roads'); await page.waitForTimeout(700); await shot(page, 'choices'); if (!isFold()) expect(await page.getByLabel('Side panel', { exact: true }).evaluate((n) => [...n.querySelectorAll('button')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))).toEqual([]);
  await page.getByRole('switch', { name: 'Avoid tolls' }).click(); await expect(one).toContainText('Temple Lane'); await expect(list).not.toContainText('Toll Bypass');
  await page.getByRole('switch', { name: 'Avoid narrow roads' }).click(); await expect(one).toContainText('NH 66'); await expect(one).toContainText('no tolls'); await expect(list.getByRole('radio', { name: /Temple Lane/ })).toContainText('5.4 km small roads');
  await page.getByRole('switch', { name: 'Avoid narrow roads' }).click(); await expect(one).toContainText('Temple Lane'); await page.getByRole('radio', { name: 'Wider roads' }).click(); await expect(one).toContainText('NH 66'); await page.waitForTimeout(700); await shot(page, 'wider');
  expect((await recs(page, 'settings'))[0].routeChoice).toEqual({ prefer: 'wide', avoidTolls: true, avoidNarrow: false });
  await list.getByRole('radio', { name: /Temple Lane/ }).click(); await page.getByRole('button', { name: 'Start navigation' }).click(); // the driver's own pick wins
  const bar = page.getByRole('region', { name: 'Navigation' }); await expect(bar).toBeVisible(); await expect(bar).toContainText('8.6 km'); await page.waitForTimeout(700); await shot(page, 'bar');
  await page.getByRole('button', { name: 'Mute voice' }).click(); await expect(page.getByRole('button', { name: 'Turn on voice' })).toBeVisible(); expect((await recs(page, 'settings'))[0].voice).toBe(false);
  await page.getByRole('button', { name: 'Other routes' }).click(); await page.getByRole('button', { name: 'Route options' }).click(); await expect(one).toContainText('NH 66'); await expect(bar).toBeVisible(); await page.waitForTimeout(700); await shot(page, 'others'); await page.getByRole('button', { name: 'Use this route' }).click(); await expect(list).toBeHidden(); await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  expect(await recs(page, 'nav')).toHaveLength(1); // still one drive
  const n = asked.length; await drive(page, Array.from({ length: 6 }, (_, i) => [8.53 + i * 0.0003, 76.92]), 200); await expect.poll(() => asked.length).toBeGreaterThan(n); expect(asked.at(-1)).toMatchObject({ costing: 'truck', costing_options: { truck: { use_tolls: 0 } } }); // a new way keeps to what was asked
  await page.getByRole('button', { name: 'Stop', exact: true }).click(); await expect(bar).toBeHidden();
});

test('route choices when the service that knows them is down', async ({ page }) => {
  await addHere(page, 'Airport', 8.54, 76.95); await page.context().setGeolocation({ latitude: 8.5241, longitude: 76.9366, accuracy: 5 });
  await tab(page, 'Places').click(); await page.getByRole('button', { name: /^Airport/ }).first().click(); await page.getByRole('button', { name: 'Choose a route' }).click(); await page.getByRole('switch', { name: 'Avoid tolls' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'could not be applied' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Start navigation' })).toBeEnabled();
});

test('recording by itself, without navigation', async ({ page }) => {
  await tab(page, 'Settings').click(); const sw = page.getByRole('switch', { name: /Record automatically/ }); await expect(sw).not.toBeChecked(); await sw.click(); await expect(sw).toBeChecked(); await page.waitForTimeout(300); await shot(page, 'autorecord'); await tab(page, 'Map').click();
  await drive(page, [[8.5241, 76.93661], [8.5245, 76.9366], [8.5255, 76.9366], [8.5265, 76.9366], [8.5275, 76.9366]], 250); await expect(page.getByRole('button', { name: 'Recording' })).toBeVisible();
  await tab(page, 'History').click(); await expand(page); await page.getByRole('button', { name: 'Finish this journey now' }).click(); await expect(page.getByText('Journey finished and saved')).toBeVisible();
  await expect.poll(async () => (await recs(page, 'track')).map((t) => t.status)).toEqual(['done']); await page.reload(); await expect(page.getByLabel('GPS good')).toBeVisible();
  await drive(page, [[8.5277, 76.9366], [8.5295, 76.9366], [8.531, 76.9366]], 300); await expect(page.getByRole('button', { name: 'Recording' })).toBeVisible(); // still on after opening again, and ready for the next one
  await tab(page, 'History').click(); await expand(page); await sw.click(); await page.getByRole('button', { name: 'Stop recording' }).click(); await expect(sw).not.toBeChecked(); await expect.poll(async () => (await recs(page, 'track')).map((t) => t.status)).toEqual(['done', 'done']);
});

test('a dot instead of words, movement only, and the battery saver', async ({ page }) => {
  await tab(page, 'Settings').click(); await page.getByRole('switch', { name: /Record automatically/ }).click(); await tab(page, 'Map').click();
  const red = page.getByRole('button', { name: 'Recording', exact: true }), green = page.getByRole('button', { name: 'Ready to record' }); await expect(green).toBeVisible(); await expect(green).toHaveText('');
  await drive(page, [[8.5245, 76.9366], [8.5255, 76.9366], [8.5265, 76.9366], [8.5275, 76.9366]], 250); await expect(red).toBeVisible(); await expect(red).toHaveText(''); await page.waitForTimeout(600); await shot(page, 'dot');
  const n = (await stored(page, 'points')).length; await drive(page, Array.from({ length: 12 }, (_, i) => [8.5275 + (i % 3) * 0.00002, 76.9366]), 150); expect((await stored(page, 'points')).length).toBe(n); // standing still adds nothing
  await expect(green).toBeVisible({ timeout: 25000 }); await drive(page, [[8.5285, 76.9366]], 300); await expect(red).toBeVisible(); expect((await stored(page, 'points')).length).toBe(n + 1);
  await tab(page, 'Settings').click(); const pick = page.getByLabel('Battery saver'); await expect(pick).toHaveValue('off'); await pick.selectOption('on'); await expect(page.getByText('Saving now.')).toBeVisible(); await expect(page.locator('html')).toHaveClass(/dark/); await pick.scrollIntoViewIfNeeded(); await shot(page, 'saver');
  await page.reload(); await expect(page.locator('html')).toHaveClass(/dark/); await tab(page, 'Settings').click(); await expect(pick).toHaveValue('on'); await pick.selectOption('off'); await expect(page.locator('html')).not.toHaveClass(/dark/);
});

test('Google information: free chargers nearby, hours and reviews', async ({ page }) => {
  await tab(page, 'Settings').click(); await page.getByRole('textbox', { name: 'Google Maps key' }).fill('k'); await page.getByRole('button', { name: 'Save Google Maps key' }).click(); await page.getByRole('switch', { name: /Google information/ }).click(); await tab(page, 'Map').click();
  await page.getByRole('button', { name: 'Find nearby' }).click(); await page.getByRole('search').locator('..').getByRole('button', { name: 'EV charging', exact: true }).click(); await expand(page); const goec = page.getByRole('button', { name: /Goec Charging Station/ }); await expect(goec).toContainText('★ 4.6, Open, 1 of 1 free'); await expect(page.getByRole('button', { name: /chargeMOD/ })).toContainText('0 of 2 free');
  expect(await page.evaluate(() => JSON.parse(localStorage['goto.prefs']).mapStyle)).toBe('google'); await page.waitForTimeout(500); await shot(page, 'chargers'); await goec.click(); // Google's places belong on Google's map
  const info = page.getByRole('region', { name: 'Google information' }); await expect(info).toContainText('CCS 2, 30 kW'); await expect(info).toContainText('1 of 1 free'); await expect(info).toContainText('Open now'); await expect(info).toContainText('Google Maps'); await info.getByText('1 review').click(); await expect(info).toContainText('Asha'); await page.waitForTimeout(400); await shot(page, 'charger');
  await page.getByRole('button', { name: 'Save place' }).click(); await page.getByRole('dialog').getByRole('button', { name: /No folder/ }).click(); await page.getByLabel('Your name for it').fill('My charger'); await page.getByRole('dialog').getByRole('button', { name: 'Save place' }).click(); await expect(page.getByRole('heading', { name: 'My charger' })).toBeVisible();
  const [p] = await recs(page, 'poi'); expect(p).toMatchObject({ name: 'My charger', googleId: 'P1' }); expect(JSON.stringify(p)).not.toContain('Goec'); await expect(info).toContainText('1 of 1 free'); // looked up fresh, not stored
});

test('driving back the same way, from the journey under way and from history', async ({ page }) => {
  await page.addInitScript(() => { const g = navigator.geolocation, w = g.watchPosition.bind(g), t0 = Date.now(); g.watchPosition = (ok, no, o) => w((p) => ok({ coords: p.coords, timestamp: t0 + (p.timestamp - t0) * 60 } as GeolocationPosition), no, o); }); await page.reload(); // a minute of driving in each second
  const heading = (n: string | RegExp) => page.getByRole('heading', { name: n }), list = page.getByRole('radiogroup', { name: 'Routes' }), bar = page.getByRole('region', { name: 'Navigation' }), up = Array.from({ length: 9 }, (_, i): [number, number] => [8.5241 + i * 0.001, 76.9366]), right = Array.from({ length: 8 }, (_, i): [number, number] => [8.5321, 76.9376 + i * 0.001]);
  await tab(page, 'Settings').click(); await page.getByRole('switch', { name: /Record automatically/ }).click(); await tab(page, 'Map').click(); await drive(page, [...up, ...right], 90); await expect(page.getByRole('button', { name: 'Recording' })).toBeVisible();
  await tab(page, 'History').click(); await expand(page); await page.getByRole('button', { name: 'Go back the same way' }).click(); await expect(heading('To where you started')).toBeVisible();
  await expect(list.getByRole('radio').first()).toContainText('The way you came'); await expect(list.getByRole('radio').first()).toBeChecked(); await expect(list.getByRole('radio').nth(1)).toBeVisible(); await expect(page.getByText('Watch the road signs.')).toBeVisible(); await page.waitForTimeout(700); await shot(page, 'back');
  await page.getByRole('button', { name: 'Start navigation' }).click(); await expect(bar).toContainText('Turn left'); await drive(page, [...right].reverse().slice(1), 120); await drive(page, [...up].reverse().slice(0, 4), 120); await page.waitForTimeout(300); await shot(page, 'backdrive');
  await drive(page, [[8.5281, 76.9376], [8.528, 76.9379], [8.5279, 76.9381], [8.5278, 76.9383], [8.5277, 76.9385]], 250); await page.getByRole('button', { name: 'Other routes' }).click(); await page.getByRole('button', { name: 'Route options' }).click(); await expect(list.getByRole('radio').first()).toContainText('The way you came'); // left the path: led back to it, not sent another way
  await page.getByText('Directions', { exact: true }).click(); await expect(page.getByText('Follow your recorded path').first()).toBeVisible(); await page.getByRole('button', { name: 'Close route' }).click();
  await drive(page, [...up].reverse().slice(4), 150); await expect(bar).toContainText(/arrived/i); await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await tab(page, 'History').click(); await expand(page); await page.getByRole('button', { name: 'Finish this journey now' }).click(); await expect.poll(async () => (await recs(page, 'track')).map((t) => t.status)).toEqual(['done']);
  await page.unrouteAll(); await page.route(/openstreetmap\.de|valhalla/, (r) => r.abort()); // no connection to any routing service
  await drive(page, [[8.5281, 76.9366]], 200); await page.getByRole('button', { name: /, 1 journey/ }).click(); await page.getByRole('button', { name: /(Drive|Walk) back the same way/ }).click(); await expect(list.getByRole('radio')).toHaveCount(1); await page.getByRole('button', { name: 'Start navigation' }).click(); await expect(bar).toBeVisible();
});

test('one touch drives the best way, with the other ways beside it', async ({ page }) => {
  await fakeValhalla(page); await addHere(page, 'Tea shop', 8.566, 76.9365); await addHere(page, 'Bridge', 8.54, 76.9345); await addHere(page, 'Airport', 8.6, 76.95); await page.context().setGeolocation({ latitude: 8.5241, longitude: 76.9366, accuracy: 5 });
  await tab(page, 'Places').click(); await page.getByRole('button', { name: /^Airport/ }).first().click(); const go = page.getByRole('group', { name: 'Quick actions' }).getByRole('button', { name: 'Drive me' }); await expect(go).toBeVisible();
  const box = (await go.boundingBox())!, vp = page.viewportSize()!; expect(box.y).toBeGreaterThan(vp.height * 0.8); if (!isFold()) expect(box.x + box.width).toBeLessThan(vp.width * 0.4); await page.waitForTimeout(500); await shot(page, 'place'); await go.click();
  const bar = page.getByRole('region', { name: 'Navigation' }), ways = page.getByRole('region', { name: 'Other ways' }); await expect(bar).toBeVisible();
  const near = page.getByRole('region', { name: 'Nearby places' }); await expect(near).toContainText('Bridge'); const text = await near.innerText(); expect(text.indexOf('Bridge')).toBeLessThan(text.indexOf('Tea shop')); expect(text.indexOf('Tea shop')).toBeGreaterThan(0); await page.waitForTimeout(900); await shot(page, 'onway'); // saved places, next one first
  await expect(ways).toBeHidden(); const alt = page.getByRole('button', { name: 'Other routes' }); await alt.click(); await expect(ways).toContainText('Temple Lane'); await expect(ways).toContainText('NH 66'); await page.waitForTimeout(1200); await shot(page, 'ways');
  await ways.getByRole('button', { name: /NH 66/ }).click(); await expect(ways).toBeHidden(); await alt.click(); await expect(ways).toContainText('Toll Bypass'); await expect(ways).not.toContainText('NH 66'); await expect(ways).toContainText('4 min shorter');
  await drive(page, [[8.528, 76.9385], [8.533, 76.941], [8.54, 76.9445]], 250); await expect(ways.getByText('Looking for other ways')).toBeVisible(); await alt.click(); await expect(ways).toBeHidden(); await expect(bar).toBeVisible(); expect(await recs(page, 'nav')).toHaveLength(1); // the other roads are behind now
  await page.getByRole('button', { name: 'Stop', exact: true }).click(); await expect(bar).toBeHidden();
});

test('shortcuts under the search box', async ({ page }) => {
  let down = 0; await page.route('https://overpass-api.de/**', (r) => { down++; return r.fulfill({ status: 504, body: '' }); }); await page.route('https://overpass.private.coffee/**', (r) => r.fulfill({ json: { elements: [{ type: 'node', id: 9, lat: 8.53, lon: 76.94, tags: { name: 'Palayam Juma Masjid' } }] } }));
  await page.getByRole('button', { name: 'Find nearby' }).click(); await expect(page.locator('input:focus')).toHaveCount(0); await expect(page.getByText('Find in the part of the map you see')).toBeVisible(); // no keyboard in the way
  const menu = page.getByRole('search').locator('..'); for (const n of ['EV charging', 'Restaurants', 'Toilets', 'Hotels', 'Tourist places', 'Points of interest', 'Masjid']) await expect(menu.getByRole('button', { name: n, exact: true })).toBeInViewport(); await shot(page, 'shortcuts');
  const asked = page.waitForRequest(/overpass-api/); await menu.getByRole('button', { name: 'Masjid', exact: true }).click(); expect(decodeURIComponent((await asked).postData()!)).toContain('[religion=muslim]'); await expect(page.getByRole('heading', { name: 'Masjid' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Palayam Juma Masjid' })).toBeVisible(); expect(down).toBe(1); // the second server answered
  // the area is the user's choice
  await page.getByRole('button', { name: 'Clear results' }).click(); await page.getByRole('button', { name: 'Find nearby' }).click(); await page.getByRole('button', { name: 'Change', exact: true }).click(); const area = page.getByLabel('Look for places'); await expect(area).toBeInViewport(); await page.waitForTimeout(200); await shot(page, 'area'); await area.selectOption({ label: 'Within 200 km of me' });
  expect((await recs(page, 'settings'))[0].searchKm).toBe(200); await tab(page, 'Map').click(); const boxes: number[] = []; page.on('request', (r) => { const m = /private\.coffee/.test(r.url()) && /\[bbox:([\d.]+),[\d.]+,([\d.]+)/.exec(decodeURIComponent(r.postData() ?? '')); if (m) boxes.push(Math.round((+m[2] - +m[1]) * 111.195 / 2)); });
  await page.getByRole('button', { name: 'Find nearby' }).click(); await expect(page.getByText('Find within 200 km of you')).toBeVisible(); await menu.getByRole('button', { name: 'Masjid', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Masjid' })).toBeVisible(); expect(boxes.map((x) => Math.round(x / 5) * 5)).toEqual([10, 200]); // two questions at most
  expect(down).toBe(1); // told it was busy once, the first server is left alone
  const typed = page.waitForRequest((r) => /photon/.test(r.url()) && r.url().includes('bbox')); await search(page).fill('Temple'); const bb = new URL((await typed).url()).searchParams.get('bbox')!.split(',').map(Number); expect(Math.round((bb[3] - bb[1]) * 111.195 / 2)).toBe(200);
});

test('a trip planned by itself, driven stop by stop', async ({ page }) => {
  for (const [n, lat] of [['Far fort', 8.60], ['Middle mall', 8.56], ['Near beach', 8.54], ['Not this one', 8.58]] as const) await addHere(page, n, lat, 76.9366);
  await page.context().setGeolocation({ latitude: 8.5241, longitude: 76.9366, accuracy: 5 }); await page.waitForTimeout(400);
  await tab(page, 'Trips').click(); await page.getByRole('button', { name: 'Plan automatically' }).click(); const d = page.getByRole('dialog', { name: 'Plan automatically' }); await expect(d.getByRole('button', { name: 'Tick a place' })).toBeDisabled();
  for (const n of ['Far fort', 'Near beach', 'Middle mall']) await d.getByRole('checkbox', { name: new RegExp(n) }).click(); await page.waitForTimeout(200); await shot(page, 'planner');
  await d.getByRole('checkbox', { name: 'Come back to where I start' }).check(); await d.getByRole('button', { name: 'Plan 3 places' }).click(); await expect(d).toBeHidden(); await expect(page.getByText(/of driving$/)).toBeVisible();
  let [t] = await recs(page, 'trip'); const names = t.stops.map((x: any) => x.name); expect(names[0]).toBe('My location'); expect(names.at(-1)).toBe('Back to the start'); expect([...names.slice(1, -1)].sort()).toEqual(['Far fort', 'Middle mall', 'Near beach']); expect(t.route.legs).toHaveLength(4);
  await page.getByRole('button', { name: 'Back to trips' }).click(); await page.getByRole('button', { name: 'Plan automatically' }).click(); await d.getByLabel('Search your places').fill('a'); for (const n of ['Far fort', 'Near beach', 'Middle mall']) await d.getByRole('checkbox', { name: new RegExp(n) }).click(); await d.getByRole('button', { name: 'Plan 3 places' }).click(); await expect(page.getByText(/of driving$/)).toBeVisible();
  t = (await recs(page, 'trip')).sort((a, b) => b.createdAt - a.createdAt)[0]; expect(t.stops.map((x: any) => x.name)).toEqual(['My location', 'Near beach', 'Middle mall', 'Far fort']); await expect(page.getByRole('listitem').filter({ hasText: 'Near beach' })).toContainText(/^1Near beach1\.\d km$/); await page.waitForTimeout(700); await shot(page, 'planned');
  await expand(page); await page.getByRole('button', { name: 'Drive this trip' }).click(); await page.getByRole('button', { name: 'Start navigation' }).click(); const bar = page.getByRole('region', { name: 'Navigation' }); await expect(bar).toBeVisible();
  if (!isFold()) await expect(page.getByRole('region', { name: 'Stops' }).getByRole('listitem')).toHaveText([/Near beach/, /Middle mall/, /Far fort/]); else await expect(page.getByText('2 more')).toBeVisible(); await page.waitForTimeout(600); await shot(page, 'stops');
  await drive(page, [[8.53, 76.9366], [8.536, 76.9366], [8.5405, 76.9366], [8.545, 76.9366]], 250); if (!isFold()) await expect(page.getByRole('region', { name: 'Stops' }).getByRole('listitem')).toHaveText([/Middle mall/, /Far fort/]); else await expect(page.getByText('1 more')).toBeVisible(); // the first is done
});

test('add place takes the pin on the map, or the live location', async ({ page }) => {
  const box = (await page.locator('canvas').boundingBox())!, x = box.x + box.width * 0.5, y = box.y + box.height * 0.42;
  await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up(); const pin = page.getByRole('button', { name: 'Add this pin' }); await expect(pin).toBeVisible(); await page.waitForTimeout(500); await shot(page, 'addpin'); await pin.click();
  const card = page.getByRole('region', { name: 'Place saved' }); await expect(card).toContainText('pin on the map'); let [p] = await recs(page, 'poi'); expect(p.source).toBe('map'); expect(Math.hypot(p.lat - 8.5241, p.lon - 76.9366)).toBeGreaterThan(0.0001);
  await card.getByRole('button', { name: 'Move the pin on the map' }).click(); await page.mouse.click(x + 60, y); await expect(page.getByText('Pin moved')).toBeVisible(); expect((await recs(page, 'poi'))[0].lon).toBeGreaterThan(p.lon); await card.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Add place' }).click(); await expect(card).toContainText('live location'); await card.getByRole('button', { name: 'Done' }).click(); p = (await recs(page, 'poi')).find((q) => q.source === 'gps'); expect([p.lat, p.lon]).toEqual([8.5241, 76.9366]);
  await search(page).fill('10.0889, 77.0595'); await search(page).press('Enter'); await expect(pin).toBeVisible(); await page.getByRole('button', { name: 'Back to results' }).click(); await page.waitForTimeout(800); // looking at another town
  await page.getByRole('button', { name: 'Add place' }).click(); await expect(page.getByRole('button', { name: 'A spot on the map' })).toBeVisible(); await shot(page, 'addask'); await page.getByRole('button', { name: 'My live location' }).click(); await expect(card).toContainText('live location');
});

test('a new person makes an account, the owner lets them in, and nobody signs in twice', async ({ page, browser }) => {
  const me = test.info().project.name, name = `asha-${me}`, ctx = await browser.newContext({ ...test.info().project.use, storageState: undefined }), her = await ctx.newPage(); await fakes(her); await her.addInitScript(() => { if (!sessionStorage.getItem('new')) { sessionStorage.setItem('new', '1'); localStorage.removeItem('goto.prefs'); } }); await her.goto('/');
  const hi = her.getByRole('dialog', { name: 'Welcome to GoTo' }); await expect(hi).toBeVisible(); await her.waitForTimeout(400); await shot(her, 'welcome');
  await hi.getByLabel('Username').fill(me); await hi.getByLabel(/^Password/).fill('my own password'); await hi.getByRole('button', { name: 'Create account' }).click(); await expect(hi.getByRole('alert')).toContainText('taken'); await hi.getByLabel('Username').fill(name); await hi.getByRole('button', { name: 'Create account' }).click(); await expect(hi).toBeHidden();
  await addHere(her, 'Her place', 8.6, 76.9); await tab(her, 'Settings').click(); await expect(her.getByText('Waiting for approval.')).toBeVisible(); await expect(her.getByRole('region', { name: 'People' })).toHaveCount(0);
  await tab(page, 'Settings').click(); await page.getByLabel('Username').fill(me); await page.getByLabel('Password').fill('test-password'); await page.getByRole('button', { name: 'Sign in' }).click(); const people = page.getByRole('region', { name: 'People' }); await expect(people).toContainText(name); await people.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await shot(page, 'people');
  await people.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: 'Approve' }).click(); await expect(page.getByText(`${name} can use GoTo now`)).toBeVisible(); expect((await recs(page, 'poi')).map((p) => p.name)).not.toContain('Her place');
  await her.reload(); await expect(hi).toBeHidden(); await tab(her, 'Settings').click(); await expect(her.getByText('Everything is uploaded.')).toBeVisible({ timeout: 15000 }); await expect(her.getByText('Waiting for approval.')).toBeHidden(); // still signed in, and let in
  await people.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: 'Block' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Block' }).click(); await expect(people).toContainText('Blocked'); await ctx.close();
});

/** Asks the real services, to see what they answer. Not part of the normal run. */
test('live routes', async ({ page }) => {
  test.setTimeout(700000);
  test.skip(!process.env.LIVE || isFold(), 'only on request'); await page.unrouteAll();
  for (const [km, n] of [[300, 'EV charging']] as const) { await tab(page, 'Settings').click(); await page.getByLabel('Look for places').selectOption({ label: `Within ${km} km of me` }); await tab(page, 'Map').click(); await page.getByRole('button', { name: 'Find nearby' }).click(); const t0 = Date.now(); await page.getByRole('search').locator('..').getByRole('button', { name: n, exact: true }).click(); const h = page.getByRole('heading', { name: n, exact: true }); await h.waitFor({ timeout: 100000 }).catch(() => {}); console.log(`live area ${n} ${km} km, ${Math.round((Date.now() - t0) / 1000)} s: ${await h.count() ? (await h.locator('../..').innerText()).split('\n').slice(1, 2).concat((await h.locator('../..').innerText()).split('\n').slice(-2)) : 'none'}`); if (await h.count()) await page.getByRole('button', { name: 'Clear results' }).click(); await page.waitForTimeout(3000); }
  await tab(page, 'Settings').click(); await page.getByLabel('Look for places').selectOption({ label: 'In the part of the map I see' }); await tab(page, 'Map').click();
  for (const n of ['Masjid']) {
    await page.getByRole('button', { name: 'Find nearby' }).click(); await page.getByRole('search').locator('..').getByRole('button', { name: n, exact: true }).click();
    const h = page.getByRole('heading', { name: n, exact: true }); await h.waitFor({ timeout: 45000 }).catch(() => {}); console.log(`live nearby ${n}: ${await h.count() ? (await h.locator('../..').innerText()).split('\n').slice(1, 7).join(' | ') : await page.getByRole('status').allInnerTexts()}`);
    if (await h.count()) await page.getByRole('button', { name: 'Clear results' }).click(); await page.waitForTimeout(1500);
  }
  for (const [from, name, lat, lon] of [[[8.552, 76.88], 'Sreekaryam', 8.548, 76.94], [[8.4875, 76.952], 'Kochi', 9.9816, 76.2999]] as const) {
    await addHere(page, name, lat, lon); await page.context().setGeolocation({ latitude: from[0], longitude: from[1], accuracy: 5 }); await page.waitForTimeout(400);
    await tab(page, 'Places').click(); await page.getByRole('button', { name: new RegExp(`^${name}`) }).first().click(); await page.getByRole('button', { name: 'Choose a route' }).click();
    const list = page.getByRole('radiogroup', { name: 'Routes' }), say = async (what: string) => { await expect(list).toHaveAttribute('aria-busy', /false|undefined/).catch(() => {}); await page.waitForTimeout(9000); for (const t of await list.getByRole('radio').allInnerTexts()) console.log(`live route to ${name}, ${what}: ${t.replace(/\n/g, ' | ')}`); };
    await expect(list).toBeVisible({ timeout: 25000 }); await say('fastest'); await page.getByRole('switch', { name: 'Avoid narrow roads' }).click(); await say('avoiding narrow'); await page.getByRole('switch', { name: 'Avoid narrow roads' }).click(); await page.waitForTimeout(3000); await page.getByRole('switch', { name: 'Avoid tolls' }).click(); await say('avoiding tolls'); await page.getByRole('switch', { name: 'Avoid tolls' }).click(); await page.waitForTimeout(3000); await page.getByRole('button', { name: 'Close route' }).click();
  }
});
