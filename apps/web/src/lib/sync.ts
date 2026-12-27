import { usePower } from './power.ts';
import { create } from 'zustand';
import { packPoint, recKey, unpackPoint, type PackedPoint, type SyncResponse } from '@goto/shared';
import { db } from './db/index.ts';
import { isNative, native } from './native.ts';
import { ApiError, api, getAccount, loadAccount, request, setAccount, type Account } from './api.ts';
import { toast, ui } from '../store/ui.ts';
import { useRec } from './recorder.ts';
import { applyRemote, loadAll, markClean, onLocalChange, useData } from '../store/data.ts';

interface SyncState { account: Account | null; state: 'idle' | 'syncing' | 'error' | 'signedOut'; ready: boolean; waiting: boolean; admin: boolean; requests: number; last: number | null; error: string; pending: { records: number; points: number; blobs: number } }
export const useSync = create<SyncState>(() => ({ ready: false, waiting: false, admin: false, requests: 0, account: null, state: 'signedOut', last: null, error: '', pending: { records: 0, points: 0, blobs: 0 } }));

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
      useSync.setState({ state: 'idle', last, error: '', waiting: false }); void whoAmI();
    } catch (e) {
      fails++;
      if (e instanceof ApiError && e.status === 401) { await setAccount(null); useSync.setState({ account: null, state: 'signedOut', error: 'Sign in again to continue syncing. Nothing on this device was lost.' }); }
      else useSync.setState({ state: 'error', error: (e as Error).message, waiting: e instanceof ApiError && e.code === 'waiting' });
    }
    await count();
  })().finally(() => {
    running = null;
    if (!getAccount()) return;
    // Something changed while this ran: go again soon. Its own timer was replaced by the one set here.
    if ((again || touched) && !fails) { again = false; schedule(1000); } else schedule(useSync.getState().waiting ? 60000 : fails ? Math.min(300000, 5000 * 2 ** Math.min(fails, 6)) : usePower.getState().saving ? 900000 : 120000);
  });
  return running;
}

let asked = 0;
/** For the owner: is anybody waiting to be let in? */
export async function whoAmI(now = false): Promise<void> {
  if (!getAccount() || (!now && Date.now() - asked < 600000)) return;
  asked = Date.now();
  const me = await api<{ admin?: boolean; requests?: number }>('/api/me').catch(() => null); if (!me) return;
  const n = me.requests ?? 0, more = n > useSync.getState().requests; useSync.setState({ admin: !!me.admin, requests: n });
  if (more && !now) toast(n === 1 ? 'Someone would like an account on your server.' : `${n} people would like an account on your server.`, 'info', { label: 'See', run: () => ui({ section: 'settings', stats: false }) });
}
export const signIn = (url: string, username: string, password: string) => enter('/api/login', url, username, password);
/** Makes an account and stays signed in. True when the owner still has to approve it. */
export const signUp = (url: string, username: string, password: string) => enter('/api/register', url, username, password);
async function enter(path: string, url: string, username: string, password: string): Promise<boolean> {
  const base = url.trim().replace(/\/+$/, '');
  const held = await db().getKv<string>('owner'); if (held && path === '/api/register') throw new Error('This device already holds the travel data of an account. Sign in to that one, or remove the data in Settings first.');
  const r = await request(path, { method: 'POST', json: { username, password, device: isNative ? 'Android app' : 'Web' }, base, anonymous: true });
  const s = await r.json() as { token: string; userId: string; username: string; waiting?: boolean };
  const owner = await db().getKv<string>('owner');
  if (owner && owner !== s.userId) throw new Error('This device still holds another account’s travel data. Remove it in Settings first, so the two never mix.');
  await db().setKv('owner', s.userId);
  await setAccount({ url: base, token: s.token, userId: s.userId, username: s.username }); asked = 0;
  await tellNative();
  useSync.setState({ account: getAccount(), state: 'idle', error: '', waiting: !!s.waiting, admin: false, requests: 0 });
  void syncNow();
  return !!s.waiting;
}
export async function signOut(): Promise<void> {
  await api('/api/logout', {}).catch(() => {});
  await setAccount(null); await tellNative();
  useSync.setState({ account: null, state: 'signedOut', waiting: false, admin: false, requests: 0 });
}
async function tellNative() { const a = getAccount(); if (isNative) await native.configureSync({ url: a?.url ?? '', token: a?.token ?? '', deviceId: await deviceId() }); }

export async function initSync(): Promise<void> {
  const account = await loadAccount();
  useSync.setState({ ready: true, account, state: account ? 'idle' : 'signedOut', last: (await db().getKv<number>('lastSync')) ?? null });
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
