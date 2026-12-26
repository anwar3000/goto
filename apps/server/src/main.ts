import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.ts';
import { migrate, pgDb } from './db.ts';
import { createUser, normalizeName } from './auth.ts';
import { buildApp } from './app.ts';

const cfg = loadConfig(), db = pgDb(cfg.databaseUrl);
for (let i = 0; ; i++) {
  try { await db.query('SELECT 1'); break; } catch (e) {
    if (i >= 30) throw e;
    console.log(`waiting for the database (${(e as Error).message})`); await new Promise((r) => setTimeout(r, 2000));
  }
}
await migrate(db, fileURLToPath(new URL('../migrations', import.meta.url)), (m) => console.log(m));
await mkdir(cfg.dataDir, { recursive: true });
if (cfg.username && cfg.password) {
  const { rows } = await db.query('SELECT 1 FROM users WHERE username=$1', [normalizeName(cfg.username)]);
  if (!rows.length) { await createUser(db, cfg.username, cfg.password); console.log(`created user ${cfg.username}`); }
}
const app = await buildApp(db, cfg, { logger: true });
await app.listen({ port: cfg.port, host: cfg.host });
for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, async () => { await app.close(); await db.close(); process.exit(0); });
