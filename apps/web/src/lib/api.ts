import { isNative } from './native.ts';
import { db } from './db/index.ts';

export interface Account { url: string; token: string; userId: string; username: string }
export const DEFAULT_SERVER = isNative ? 'https://goto.thepetals.cc' : '';
let account: Account | null = null;
export const getAccount = () => account;
export async function loadAccount() { account = (await db().getKv<Account>('account')) ?? null; return account; }
export async function setAccount(a: Account | null) { account = a; await db().setKv('account', a ?? undefined); }

export class ApiError extends Error { constructor(message: string, readonly status: number, readonly code?: string) { super(message); } }

export async function request(path: string, init: RequestInit & { json?: unknown; base?: string; anonymous?: boolean } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.json !== undefined) headers.set('content-type', 'application/json');
  if (account && !init.anonymous) headers.set('authorization', `Bearer ${account.token}`);
  let r: Response;
  try {
    r = await fetch(`${init.base ?? account?.url ?? DEFAULT_SERVER}${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body, signal: init.signal ?? AbortSignal.timeout(60000) });
  } catch { throw new ApiError('Your GoTo server cannot be reached. Everything is kept on this device until it can.', 0); }
  if (!r.ok) {
    const e = await r.json().catch(() => null);
    throw new ApiError(e?.error ?? `The server answered with error ${r.status}.`, r.status, e?.code);
  }
  return r;
}
export const api = async <T,>(path: string, json?: unknown): Promise<T> => (await request(path, json === undefined ? {} : { method: 'POST', json })).json() as Promise<T>;
