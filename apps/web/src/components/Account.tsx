import { useCallback, useEffect, useState } from 'react';
import { useSync, signIn, signUp, whoAmI } from '../lib/sync.ts';
import { DEFAULT_SERVER, api } from '../lib/api.ts';
import { isNative } from '../lib/native.ts';
import { confirm, report, setPrefs, toast, useUi } from '../store/ui.ts';
import { ago } from '../lib/format.ts';

/** Signing in and making an account, one form with two sides. */
export function AccountForm({ start = 'in' }: { start?: 'in' | 'new' }) {
  const [side, setSide] = useState(start), [u, setU] = useState(''), [p, setP] = useState(''), [show, setShow] = useState(false), [url, setUrl] = useState(DEFAULT_SERVER), [busy, setBusy] = useState(false), [err, setErr] = useState(''), fresh = side === 'new';
  const go = async () => {
    setBusy(true); setErr('');
    try { const waiting = await (fresh ? signUp : signIn)(url, u, p); setP(''); setPrefs({ welcomed: true }); toast(waiting ? 'Account created. It starts uploading once the owner of the server approves it.' : fresh ? 'Account created' : 'Signed in'); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-raised p-1" role="tablist">{([['in', 'I have an account'], ['new', 'I am new here']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={side === k} onClick={() => { setSide(k); setErr(''); }} className={`min-h-11 rounded-md px-1 pt-0.5 text-sm leading-tight font-semibold ${side === k ? 'bg-panel shadow-sm' : 'text-muted'}`}>{l}</button>)}</div>
      <label className="mb-3 block"><span className="label">Username</span><input className="field" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" required minLength={2} maxLength={64} value={u} onChange={(e) => setU(e.target.value)} /></label>
      <label className="mb-1 block"><span className="label">{fresh ? 'Password, 8 characters or more' : 'Password'}</span><input className="field" type={show ? 'text' : 'password'} autoComplete={fresh ? 'new-password' : 'current-password'} required minLength={fresh ? 8 : 1} value={p} onChange={(e) => setP(e.target.value)} /></label>
      <label className="mb-3 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-go" checked={show} onChange={(e) => setShow(e.target.checked)} />Show what I type</label>
      {err && <p role="alert" className="mb-3 text-rec">{err}</p>}
      <button className="btn btn-go w-full" disabled={busy}>{busy ? 'One moment' : fresh ? 'Create account' : 'Sign in'}</button>
      <p className="mt-2 text-sm text-muted">You stay signed in on this device until you sign out.{fresh && ' There is no email, so keep the password safe: only the owner of the server can reset it.'}</p>
      <details className="mt-1"><summary className="min-h-10 cursor-pointer pt-2 text-sm font-semibold text-muted">Use a different server address</summary><input className="field" type="url" aria-label="Server address" placeholder={isNative ? 'https://goto.thepetals.cc' : 'This website'} value={url} onChange={(e) => setUrl(e.target.value)} /></details>
    </form>
  );
}

/** The first thing a new person sees. GoTo works without an account too. */
export function Welcome() {
  const { ready, account } = useSync(), welcomed = useUi((s) => s.prefs.welcomed);
  if (!ready || account || welcomed) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Welcome to GoTo" className="fixed inset-0 z-50 overflow-y-auto bg-panel" style={{ paddingTop: 'var(--sat)', paddingBottom: 'var(--sab)' }}>
      <div className="mx-auto flex min-h-full max-w-md flex-col justify-center px-5 py-6"><div className="plate mb-5 px-5 py-4"><h1 className="text-3xl font-extrabold text-white">GoTo</h1><p className="text-white">Your places, your routes and everywhere you have been.</p></div>
        <AccountForm start="new" />
        <button className="btn mt-3 w-full" onClick={() => setPrefs({ welcomed: true })}>Use without an account</button><p className="mt-1.5 text-center text-sm text-muted">Everything then stays on this device only. You can add an account later in Settings.</p></div>
    </div>
  );
}

interface Person { id: string; username: string; status: 'active' | 'waiting' | 'blocked'; admin: boolean; joined: string; seen: string | null }
/** For the owner of the server: who may use it. */
export function People() {
  const { admin, account } = useSync(), [d, setD] = useState<{ signups: string; people: Person[] } | null>(null), [busy, setBusy] = useState('');
  const load = useCallback(() => api<{ signups: string; people: Person[] }>('/api/people').then(setD).catch(report), []);
  useEffect(() => { void whoAmI(true); }, [account]);
  useEffect(() => { if (admin) void load(); }, [admin, load]);
  if (!admin || !d) return null;
  const act = async (p: Person, action: 'approve' | 'block' | 'decline', done: string) => { setBusy(p.id); try { await api(`/api/people/${p.id}`, { action }); toast(done); await load(); await whoAmI(true); } catch (e) { report(e); } finally { setBusy(''); } };
  const decline = async (p: Person) => { if (await confirm(`Decline ${p.username}?`, 'The request is removed. They can ask again with a new account.', 'Decline')) await act(p, 'decline', `${p.username} was declined`); };
  const block = async (p: Person) => { if (await confirm(`Block ${p.username}?`, 'They can no longer sign in or upload. Nothing of theirs is erased, and you can let them in again.', 'Block')) await act(p, 'block', `${p.username} is blocked`); };
  const order = { waiting: 0, active: 1, blocked: 2 };
  return (
    <section aria-label="People" className="border-t-2 border-ink pt-3"><h2 className="mb-1 text-lg">People</h2><p className="mb-3 text-sm text-muted">Everyone has their own places and journeys. You see who has an account, never what they store.</p>
      <label className="mb-3 block"><span className="label">When someone new makes an account</span><select className="field" value={d.signups} onChange={(e) => { const signups = e.target.value; void api('/api/people/signups', { signups }).then(() => { setD({ ...d, signups }); toast('Saved'); }).catch(report); }}><option value="approve">Ask me first</option><option value="open">Let everyone in</option><option value="closed">Take no new accounts</option></select></label>
      <ul className="divide-y divide-line">{[...d.people].sort((a, b) => order[a.status] - order[b.status]).map((p) => <li key={p.id} className="flex flex-wrap items-center gap-2 py-2"><span className="min-w-0 flex-1 basis-40"><span className="block truncate font-semibold">{p.username}</span><span className="block text-sm text-muted">{p.status === 'waiting' ? `Asked ${ago(Date.parse(p.joined))}` : p.status === 'blocked' ? 'Blocked' : p.seen ? `Last seen ${ago(Date.parse(p.seen))}` : 'Not signed in'}</span></span>
        {p.status === 'waiting' ? <><button className="btn btn-go" disabled={busy === p.id} onClick={() => void act(p, 'approve', `${p.username} can use GoTo now`)}>Approve</button><button className="btn" disabled={busy === p.id} onClick={() => void decline(p)}>Decline</button></> : p.admin ? null : p.status === 'active' ? <button className="btn" disabled={busy === p.id} onClick={() => void block(p)}>Block</button> : <button className="btn" disabled={busy === p.id} onClick={() => void act(p, 'approve', `${p.username} can use GoTo again`)}>Let in again</button>}</li>)}</ul>
      {!d.people.length && <p className="text-sm text-muted">Nobody else yet. Share https://goto.thepetals.cc or the app to invite people.</p>}</section>
  );
}
