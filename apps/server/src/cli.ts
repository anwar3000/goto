/** Account tools, run on the server: node dist/cli.js user-add NAME | password NAME | users */
import { createInterface } from 'node:readline/promises';
import { loadConfig } from './config.ts';
import { pgDb } from './db.ts';
import { createUser, hashPassword, normalizeName } from './auth.ts';

const [cmd, name] = process.argv.slice(2), db = pgDb(loadConfig().databaseUrl);
const ask = async () => { const r = createInterface({ input: process.stdin, output: process.stdout }); const p = await r.question('Password (visible while typing): '); r.close(); return p; };
try {
  if (cmd === 'users') console.table((await db.query('SELECT username, status, is_admin AS owner, created_at FROM users ORDER BY 1')).rows);
  else if (cmd === 'user-add' && name) { await createUser(db, name, await ask()); console.log('Added.'); }
  else if (cmd === 'approve' && name) { const r = await db.query("UPDATE users SET status='active' WHERE username=$1 RETURNING id", [normalizeName(name)]); if (!r.rows.length) throw new Error('No such user.'); console.log('Approved.'); }
  else if (cmd === 'owner' && name) { const r = await db.query("UPDATE users SET is_admin=true, status='active' WHERE username=$1 RETURNING id", [normalizeName(name)]); if (!r.rows.length) throw new Error('No such user.'); console.log('This account can now manage people.'); }
  else if (cmd === 'password' && name) {
    const p = await ask(); if (p.length < 8) throw new Error('Password must be at least 8 characters.');
    const r = await db.query('UPDATE users SET password_hash=$2 WHERE username=$1 RETURNING id', [normalizeName(name), await hashPassword(p)]);
    if (!r.rows.length) throw new Error('No such user.');
    await db.query('DELETE FROM sessions WHERE user_id=$1', [r.rows[0].id]); console.log('Changed. Every device must sign in again.');
  } else console.log('Usage: cli.js users | user-add NAME | password NAME | approve NAME | owner NAME');
} catch (e) { console.error((e as Error).message); process.exitCode = 1; } finally { await db.close(); }
