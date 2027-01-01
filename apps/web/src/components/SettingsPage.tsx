import { useEffect, useRef, useState, type ReactNode } from 'react';
import { loadAll, saveSettings, seed, settings, useSettings } from '../store/data.ts';
import { confirm, prompt, report, setPrefs, toast, useUi } from '../store/ui.ts';
import { AccountForm, People } from './Account.tsx';
import { api, setAccount } from '../lib/api.ts';
import { signOut, syncNow, useSync } from '../lib/sync.ts';
import { db } from '../lib/db/index.ts';
import { isNative, native, type TrackingStatus } from '../lib/native.ts';
import { LIMIT, googleUsed } from '../lib/google.ts';
import { setSaver, usePower } from '../lib/power.ts';
import { startRecording, stopRecording, useRec } from '../lib/recorder.ts';
import { deliver, makeBackup, restoreBackup } from '../lib/files.ts';
import { MAP_STYLES } from '../lib/mapstyle.ts';
import { queueLookups } from '../lib/places.ts';
import { ago } from '../lib/format.ts';
import { Switch } from './Dialogs.tsx';
import { RecorderCard } from './HistoryPanel.tsx';
import { ImportDialog } from './ImportDialog.tsx';
import { say } from '../store/nav.ts';

const Box = ({ title, children }: { title: string; children: ReactNode }) => <section className="border-t-2 border-ink pt-2"><h3 className="mb-2 text-lg">{title}</h3>{children}</section>;
function Pick<T extends string | number>({ label, value, options, set }: { label: string; value: T; options: [T, string][]; set: (v: T) => void }) {
  return <label className="mb-3 block"><span className="label">{label}</span><select className="field" value={value} onChange={(e) => set(options.find((o) => String(o[0]) === e.target.value)![0])}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>;
}
function Text({ label, value, set, placeholder, type = 'text' }: { label: string; value?: string; set: (v: string) => Promise<void>; placeholder?: string; type?: string }) {
  const [v, setV] = useState(value ?? ''), changed = v.trim() !== (value ?? '');
  useEffect(() => setV(value ?? ''), [value]);
  // Leaving the page in any way keeps what was typed, even if Save was never pressed.
  const latest = useRef({ v, changed, set }); useEffect(() => { latest.current = { v, changed, set }; });
  useEffect(() => () => { const l = latest.current; if (l.changed) void l.set(l.v.trim()); }, []);
  return (
    <form className="mb-3" onSubmit={(e) => { e.preventDefault(); void set(v.trim()).then(() => toast(`${label} ${v.trim() ? 'saved' : 'removed'}`)).catch(report); }}>
      <label className="block"><span className="label">{label}</span><input className="field" type={type} value={v} placeholder={placeholder} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setV(e.target.value)} /></label>
      {changed && <button className="btn btn-go mt-2 w-full" aria-label={`Save ${label}`}>Save</button>}
    </form>
  );
}

function Account() {
  const s = useSync(), left = s.pending.records + s.pending.points + s.pending.blobs;
  if (!s.account) return <Box title="Your account"><p className="mb-3 text-muted">An account keeps a permanent copy on the server and shares it between your devices. Until then everything stays on this device only.</p>{s.error && <p className="mb-3 text-rec">{s.error}</p>}<AccountForm /></Box>;
  const password = async () => { const cur = await prompt('Change password', 'Current password', '', 'Continue', 'password'); if (!cur) return; const next = await prompt('Change password', 'New password, 8 characters or more', '', 'Change password', 'password'); if (!next) return; await api('/api/account/password', { current: cur, next }); await setAccount(null); useSync.setState({ account: null, state: 'signedOut', error: 'Password changed. Sign in with the new one.' }); };
  const erase = async () => { if (!(await confirm('Delete your account on the server?', 'Every place, trip, photo and recorded journey is erased from the server. This cannot be undone. The copy on this device stays.', 'Continue'))) return; const pw = await prompt('Confirm with your password', 'Password', '', 'Delete account', 'password'); if (!pw) return; await api('/api/account/delete', { password: pw }); await setAccount(null); await db().setKv('owner', undefined); await db().setKv('since', 0); await db().markAllDirty(); await loadAll(); useSync.setState({ account: null, state: 'signedOut', error: '' }); toast('Account deleted from the server'); };
  return (
    <Box title="Your account"><p className="flex items-center gap-2 font-semibold"><span className={`size-3 rounded-full ${s.state === 'error' ? 'bg-rec' : 'bg-go'}`} role="img" aria-label={s.state === 'error' ? 'Not connected' : 'Connected'} />{s.account.username}</p>
      <p className="num mt-1 text-muted">Last synchronized {ago(s.last)}. {left ? `Waiting to upload: ${[[s.pending.records, 'changes'], [s.pending.points, 'GPS points'], [s.pending.blobs, 'photos and notes']].filter(([n]) => n).map(([n, w]) => `${n.toLocaleString('en')} ${w}`).join(', ')}.` : 'Everything is uploaded.'}</p>{s.waiting ? <p className="mt-2 rounded-lg border-2 border-warn p-3"><b>Waiting for approval.</b> The owner of the server has to let you in. GoTo works meanwhile, and uploads by itself afterwards.</p> : s.state === 'error' && <p className="mt-1 text-rec">{s.error}</p>}
      <button className="btn btn-go mt-3 w-full" disabled={s.state === 'syncing'} onClick={() => void syncNow()}>{s.state === 'syncing' ? 'Synchronizing' : 'Sync now'}</button>
      <div className="mt-2 grid grid-cols-2 gap-2"><button className="btn" onClick={() => void password().catch(report)}>Change password</button><button className="btn" onClick={() => void confirm('Sign out?', 'Your data stays on this device and on the server. New changes stop uploading.', 'Sign out', false).then((ok) => (ok ? signOut() : undefined))}>Sign out</button><button className="btn" onClick={() => void confirm('Upload everything again?', 'Use this if the server was rebuilt. Nothing is duplicated.', 'Upload again', false).then(async (ok) => { if (ok) { await db().markAllDirty(); await loadAll(); void syncNow(); } })}>Upload all again</button><button className="btn text-rec" onClick={() => void erase().catch(report)}>Delete account</button></div></Box>
  );
}

function AndroidCare() {
  const [st, setSt] = useState<TrackingStatus | null>(null), load = () => void native.trackingStatus().then(setSt);
  useEffect(() => { load(); document.addEventListener('visibilitychange', load); return () => document.removeEventListener('visibilitychange', load); }, []);
  if (!st || (st.background && st.batteryExempt)) return null;
  return <div className="mb-3 rounded-lg border-2 border-warn p-3"><p className="font-semibold">So recording is never cut short</p>{!st.batteryExempt && <><p className="mt-1 text-sm">Samsung puts apps to sleep to save power. Open the list, find GoTo and choose not to optimize it.</p><button className="btn mt-2 w-full" onClick={() => void native.batterySettings()}>Open battery settings</button></>}{!st.background && <><p className="mt-2 text-sm">Recording restarts by itself after the phone reboots only if GoTo may use location “all the time”.</p><button className="btn mt-2 w-full" onClick={() => void native.requestBackground().then(load)}>Allow all the time</button></>}</div>;
}
function Update() {
  const [m, setM] = useState('');
  const check = async () => {
    setM('Checking');
    try { const r = await fetch('https://api.github.com/repos/anwar3000/goto/releases/latest', { signal: AbortSignal.timeout(15000) }); if (r.status === 404) return setM('No release has been published yet.'); const j = await r.json(), v = String(j.tag_name).replace(/^v/, ''), a = j.assets?.find((x: { name: string }) => x.name.endsWith('.apk')); if (v === __VERSION__ || !a) return setM('This is the newest version.'); setM(''); if (await confirm(`Version ${v} is available`, 'It downloads in your browser. Open it to install over this version; your data stays.', 'Download', false)) await native.openUrl({ url: a.browser_download_url }); }
    catch { setM('Could not check. Try again when you are online.'); }
  };
  return <div className="mb-3"><button className="btn w-full" onClick={() => void check()}>Check for an update</button>{m && <p className="mt-1 text-center text-sm text-muted">{m}</p>}</div>;
}

function Saver() {
  const mode = useUi((s) => s.prefs.saver), { saving, battery } = usePower();
  return <Box title="Battery"><Pick label="Battery saver" value={mode} options={[['off', 'Off'], ['low', 'When the battery is below 20%'], ['on', 'Always on']]} set={(m) => void setSaver(m).then(() => toast('Saved')).catch(report)} />
    <p className="mb-3 text-sm text-muted">{mode !== 'off' && <b className="text-ink">{saving ? 'Saving now. ' : 'Not needed yet. '}</b>}{battery !== null && `Battery ${battery}%. `}The saver reads GPS every 5 seconds instead of every second, switches GPS off sooner when you stop, uploads less often and uses the dark screen with a simpler map. Directions during a drive stay exact. The screen itself uses a lot of power, so lower its brightness too.</p></Box>;
}

export function SettingsPage() {
  const s = useSettings(), prefs = useUi((x) => x.prefs), [imp, setImp] = useState(false), end = (k: string, v: string) => saveSettings({ endpoints: { ...settings().endpoints, [k]: v || undefined } });
  const backup = async () => { const b = await makeBackup(); if (b.missing && !(await confirm('Some journeys are not on this device', `${b.missing} recorded routes could not be fetched from the server, so the backup would leave them out.`, 'Back up the rest', false))) return; await deliver(`GoTo backup ${new Date().toISOString().slice(0, 10)}.json`, 'application/json', b.text); };
  const wipe = async () => { const p = await db().pending(), n = p.records + p.points + p.blobs; if (!(await confirm('Remove all GoTo data from this device?', n ? `${n.toLocaleString('en')} items have NOT been uploaded and will be lost for good.` : 'Everything is on your server and comes back when you sign in.', 'Remove from this device'))) return; if (useRec.getState().on) await stopRecording(); await db().clear(); await loadAll(); await seed(); await setAccount(null); useSync.setState({ account: null, state: 'signedOut', last: null, error: '' }); toast('Removed from this device'); };
  return (
    <div className="mx-auto max-w-2xl space-y-7 pb-10">
      <Account /><People />
      <Box title="Recording"><div className="-mx-3">{<RecorderCard />}</div>{isNative ? <AndroidCare /> : <p className="mb-3 text-sm text-muted">A browser can only record while this page is open with the screen on. The Android app records in the background.</p>}
        <Pick label="Count it as a stop after" value={s.stopMinutes} options={[[3, '3 minutes'], [5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes']]} set={(v) => void saveSettings({ stopMinutes: v })} />
        <Pick label="End the journey after standing still for" value={s.splitMinutes} options={[[15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours']]} set={(v) => { void saveSettings({ splitMinutes: v }).then(() => (useRec.getState().on ? startRecording() : undefined)).catch(report); }} />
        <Switch on={s.lookupAddresses} set={(v) => void saveSettings({ lookupAddresses: v }).then(queueLookups)} label="Look up addresses for stops" note="Sends the position of each stop to OpenStreetMap’s address service. Your routes are never sent." /></Box>
      <Saver />
      <Box title="Display"><Pick label="Theme" value={prefs.theme} options={[['system', 'Same as the phone'], ['light', 'Light'], ['dark', 'Dark']]} set={(theme) => setPrefs({ theme })} /><Pick label="Units" value={s.units} options={[['km', 'Kilometres'], ['mi', 'Miles']]} set={(units) => void saveSettings({ units })} /></Box>
      <Box title="Search"><div id="search-area"><Pick label="Look for places" value={s.searchKm ?? 0} options={[[0, 'In the part of the map I see'], [25, 'Within 25 km of me'], [100, 'Within 100 km of me'], [200, 'Within 200 km of me'], [300, 'Within 300 km of me']]} set={(searchKm) => void saveSettings({ searchKm }).then(() => toast('Saved'))} /></div><p className="mb-3 text-sm text-muted">Used by the Nearby menu and by typed searches. The nearest 100 are listed. Wide areas take longer.</p></Box>
      <Box title="Map and routes"><Pick label="Map" value={prefs.mapStyle} options={MAP_STYLES.map((m) => [m.id, `${m.name} (${m.note})`])} set={(mapStyle) => setPrefs({ mapStyle })} /><Text label="Google Maps key" placeholder="Optional: Map Tiles API key" value={s.keys?.google} set={(google) => saveSettings({ keys: { ...settings().keys, google: google || undefined } })} />
        <Switch on={!!s.googlePhotos && !!s.keys?.google} set={(v) => { if (v && !s.keys?.google) toast('Add your Google Maps key first.', 'info'); else void saveSettings({ googlePhotos: v }); }} label="Google information" note={`Opening hours, ratings, reviews, photos and free chargers, also in the Nearby menu. Needs “Places API (New)” on your key. Google charges after a free monthly amount; GoTo stops at ${LIMIT.toLocaleString("en")} look-ups a month on this device. Used this month: ${googleUsed().toLocaleString("en")}. Photos are counted apart, up to 6 for each place.`} />
        <Pick label="Map while driving" value={prefs.driveMap} options={[['clear', 'Clear street map, names stay upright'], ['same', 'The map chosen above']]} set={(driveMap) => setPrefs({ driveMap })} /><Pick label="Routes from" value={s.routingProvider} options={[['osrm', 'Automatic'], ['valhalla', 'Valhalla only'], ['graphhopper', 'GraphHopper (needs a key)']]} set={(routingProvider) => void saveSettings({ routingProvider })} />{s.routingProvider === 'graphhopper' && <Text label="GraphHopper key" value={s.keys?.graphhopper} set={(graphhopper) => saveSettings({ keys: { ...settings().keys, graphhopper: graphhopper || undefined } })} />}
        <Switch on={s.voice} set={(voice) => void saveSettings({ voice })} label="Spoken directions" />{s.voice && <button className="btn mb-2 w-full" onClick={() => say('In 300 metres, turn right onto Beach Road')}>Test the voice</button>}<details><summary className="min-h-10 cursor-pointer pt-2 text-sm font-semibold text-muted">Use your own map services</summary>{([['osrm', 'OSRM'], ['valhalla', 'Valhalla'], ['graphhopper', 'GraphHopper'], ['photon', 'Search (Photon)'], ['nominatim', 'Addresses (Nominatim)'], ['overpass', 'Nearby places (Overpass)']] as const).map(([k, l]) => <Text key={k} label={l} type="url" placeholder="Built-in public service" value={s.endpoints?.[k]} set={(v) => end(k, v)} />)}</details></Box>
      <Box title="Your data"><div className="grid gap-2"><button className="btn" onClick={() => void backup().catch(report)}>Back up everything to a file</button><label className="btn">Restore a backup file<input type="file" className="sr-only" accept=".json,application/json" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(restoreBackup).then((r) => { toast(`Restored ${r.restored} items and ${r.journeys} recorded routes`); void syncNow(); }).catch(report); e.target.value = ''; }} /></label><button className="btn" onClick={() => setImp(true)}>Import GPX, KML, GeoJSON or CSV</button><button className="btn text-rec" onClick={() => void wipe().catch(report)}>Remove data from this device</button></div></Box>
      {isNative && <Update />}
      <footer className="text-center text-sm text-muted">GoTo version {__VERSION__} (build {__BUILD__})</footer>
      {imp && <ImportDialog close={() => setImp(false)} />}
    </div>
  );
}
