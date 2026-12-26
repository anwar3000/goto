import { create } from 'zustand';
import { packPoint, recKey, unpackPoint, type PackedPoint, type SyncResponse } from '@goto/shared';
import { db } from './db/index.ts';
import { isNative, native } from './native.ts';
import { ApiError, api, getAccount, loadAccount, request, setAccount, type Account } from './api.ts';
import { useRec } from './recorder.ts';
import { applyRemote, loadAll, markClean, onLocalChange, useData } from '../store/data.ts';

interface SyncState { account: Account | null; state: 'idle' | 'syncing' | 'error' | 'signedOut'; last: number | null; error: string; pending: { records: number; points: number; blobs: number } }
export const useSync = create<SyncState>(() => ({ account: null, state: 'signedOut', last: null, error: '', pending: { records: 0, points: 0, blobs: 0 } }));

let running: Promise<void> | null = null, again = false, touched = false, fails = 0, timer: ReturnType<typeof setTimeout> | null = null;
const count = async () => useSync.setState({ pending: await db().pending() });
export async function deviceId() { let d = await db().getKv<string>('deviceId'); if (!d) { d = crypto.randomUUID(); await db().setKv('deviceId', d); } return d; }

function schedule(ms: number) { if (timer) clearTimeout(timer); timer = setTimeout(() => void syncNow(), ms); }

/** One full exchange. Every step is safe to repeat, so an interruption anywhere just continues next time. */
async function exchange() {
  const dev = await deviceId();
  let since = (await db().getKv<number>('since')) ?? 0;
  const refused = new Set<string>();
  for (;;) {
    const out = (await db().dirty(500 + refused.size)).filter((r) => !refused.has(recKey(r))).slice(0, 500);
    const r = await api<SyncResponse & { rejected: { key: string; reason: string }[] }>('/api/sync', { deviceId: dev, since, changes: out.map(({ dirty: _d, ...x }) => x) });
    if (r.rev < since) { // The server was restored from an older backup: give it back everything it lost.
      await db().markAllDirty(); await loadAll(); since = 0; await db().setKv('since', 0); continue;
    }
    const ok = new Set(r.accepted), sent = out.filter((x) => ok.has(recKey(x)));
    await db().clean(sent); markClean(sent);
    r.rejected.forEach((x) => { refused.add(x.key); console.warn('server refused', x.key, x.reason); });
    await applyRemote(r.conflicts); await applyRemote(r.changes);
    since = r.rev; await db().setKv('since', since);
    if (!r.more && out.length < 500) break;
  }
  for (let b = await db().unsyncedPoints(2000); b; b = await db().unsyncedPoints(2000)) {
    await api('/api/points', { trackId: b.trackId, points: b.points.map(packPoint) });
    await db().pointsSynced(b.trackId, b.points.map((p) => p.t));
  }
  for (const id of await db().unsyncedBlobs()) {
    const blob = await db().getBlob(id);
    if (blob) await request(`/api/media/${id}`, { method: 'PUT', body: blob, headers: { 'content-type': blob.type }, signal: AbortSignal.timeout(300000) });
    await db().blobSynced(id);
  }
}

export function syncNow(): Promise<void> {
  if (running) { again = true; return running; }
  if (!getAccount()) return Promise.resolve();
  touched = false;
  running = (async () => {
    useSync.setState({ state: 'syncing' });
    try {
      await exchange();
      fails = 0; const last = Date.now();
      await db().setKv('lastSync', last);
      useSync.setState({ state: 'idle', last, error: '' });
    } catch (e) {
      fails++;
      if (e instanceof ApiError && e.status === 401) { await setAccount(null); useSync.setState({ account: null, state: 'signedOut', error: 'Sign in again to continue syncing. Nothing on this device was lost.' }); }
      else useSync.setState({ state: 'error', error: (e as Error).message });
    }
    await count();
  })().finally(() => {
    running = null;
    if (!getAccount()) return;
    // Something changed while this ran: go again soon. Its own timer was replaced by the one set here.
    if ((again || touched) && !fails) { again = false; schedule(1000); } else schedule(fails ? Math.min(300000, 5000 * 2 ** Math.min(fails, 6)) : 120000);
  });
  return running;
}

export async function signIn(url: string, username: string, password: string): Promise<void> {
  const base = url.trim().replace(/\/+$/, '');
  const r = await request('/api/login', { method: 'POST', json: { username, password, device: isNative ? 'Android app' : 'Web' }, base, anonymous: true });
  const s = await r.json() as { token: string; userId: string; username: string };
  const owner = await db().getKv<string>('owner');
  if (owner && owner !== s.userId) throw new Error('This device still holds another account’s travel data. Remove it in Settings first, so the two never mix.');
  await db().setKv('owner', s.userId);
  await setAccount({ url: base, ...s });
  await tellNative();
  useSync.setState({ account: getAccount(), state: 'idle', error: '' });
  void syncNow();
}
export async function signOut(): Promise<void> {
  await api('/api/logout', {}).catch(() => {});
  await setAccount(null); await tellNative();
  useSync.setState({ account: null, state: 'signedOut' });
}
async function tellNative() { const a = getAccount(); if (isNative) await native.configureSync({ url: a?.url ?? '', token: a?.token ?? '', deviceId: await deviceId() }); }

export async function initSync(): Promise<void> {
  const account = await loadAccount();
  useSync.setState({ account, state: account ? 'idle' : 'signedOut', last: (await db().getKv<number>('lastSync')) ?? null });
  onLocalChange(() => { touched = true; void count(); if (getAccount()) schedule(1500); });
  window.addEventListener('online', () => { fails = 0; void syncNow(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void syncNow(); });
  await tellNative(); await count();
  void syncNow();
}

/** A journey's points, fetched from the server if this device does not have them all yet. */
export async function trackPoints(id: string) {
  const t = useData.getState().track[id];
  let local = await db().points(id);
  if (t && getAccount() && (local.length < t.pointCount || (t.status !== 'done' && t.id !== useRec.getState().trackId))) {
    try {
      for (let after = 0; ;) {
        const r = await api<{ points: PackedPoint[]; more: boolean }>(`/api/tracks/${id}/points?after=${after}`);
        await db().addPoints(id, r.points.map(unpackPoint), true);
        if (!r.more) break;
        after = r.points.at(-1)![0];
      }
      local = await db().points(id);
    } catch (e) { if (!local.length) throw e; }
  }
  return local;
}
export async function mediaBlob(id: string): Promise<Blob | null> {
  const local = await db().getBlob(id);
  if (local || !getAccount()) return local;
  const b = await (await request(`/api/media/${id}`)).blob();
  await db().putBlob(id, b, true);
  return b;
}
