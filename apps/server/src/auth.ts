import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { Query } from './db.ts';

const derive = (pw: string, salt: Buffer, N: number) => new Promise<Buffer>((ok, no) =>
  scrypt(pw.normalize('NFKC'), salt, 32, { N, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))));

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16), N = 32768;
  return `scrypt$${N}$${salt.toString('base64')}$${(await derive(pw, salt, N)).toString('base64')}`;
}
export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [, N, salt, key] = stored.split('$');
  const want = Buffer.from(key, 'base64');
  return timingSafeEqual(want, await derive(pw, Buffer.from(salt, 'base64'), Number(N)));
}

const sha = (t: string) => createHash('sha256').update(t).digest();
export const normalizeName = (s: string) => s.trim().toLowerCase();

export type Status = 'active' | 'waiting' | 'blocked';
export interface User { userId: string; username: string; status: Status; admin: boolean }
/** The first active account belongs to the owner of the server. */
export async function createUser(q: Query, username: string, password: string, status: Status = 'active'): Promise<string> {
  const name = normalizeName(username);
  if (!/^[a-z0-9][a-z0-9._@-]{1,63}$/.test(name)) throw new Error('Username must be 2–64 characters: letters, digits, dot, dash, underscore or @.');
  if (password.length < 8) throw new Error('Password must be at least 8 characters.');
  const id = randomUUID();
  await q.query("INSERT INTO users (id, username, password_hash, status, is_admin) VALUES ($1,$2,$3,$4::text, $4::text = 'active' AND NOT EXISTS (SELECT 1 FROM users WHERE is_admin))", [id, name, await hashPassword(password), status]);
  return id;
}

let decoy: Promise<string> | null = null;
export async function login(q: Query, username: string, password: string, device: string) {
  const u = (await q.query('SELECT id, username, password_hash FROM users WHERE username=$1', [normalizeName(username)])).rows[0];
  // Same work whether or not the name exists, so timing does not reveal usernames.
  const ok = await verifyPassword(password, u?.password_hash ?? await (decoy ??= hashPassword(randomUUID())));
  if (!u || !ok) return null;
  return startSession(q, u.id, u.username, device);
}
export async function startSession(q: Query, userId: string, username: string, device: string) {
  const token = randomBytes(32).toString('base64url');
  await q.query('INSERT INTO sessions (token_hash, user_id, device) VALUES ($1,$2,$3)', [sha(token), userId, device.slice(0, 100)]);
  return { token, userId, username };
}

export async function authenticate(q: Query, token: string): Promise<User | null> {
  const r = (await q.query(
    `UPDATE sessions s SET last_used = now() FROM users u WHERE s.token_hash=$1 AND u.id = s.user_id AND s.last_used > now() - interval '400 days' RETURNING u.id, u.username, u.status, u.is_admin`, [sha(token)])).rows[0];
  return r ? { userId: r.id, username: r.username, status: r.status, admin: r.is_admin } : null;
}
export const logout = (q: Query, token: string) => q.query('DELETE FROM sessions WHERE token_hash=$1', [sha(token)]);
