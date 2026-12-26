/** Serves the built app with the real API on an in-memory PostgreSQL + PostGIS, for end-to-end tests. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite, types } from '@electric-sql/pglite';
import { postgis } from '@electric-sql/pglite-postgis';
import { buildApp } from '../../server/src/app.ts';
import { createUser } from '../../server/src/auth.ts';
import { migrate, type Db } from '../../server/src/db.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const lite = await PGlite.create({ extensions: { postgis }, parsers: { [types.INT8]: Number } });
const db: Db = { query: (s, p) => lite.query(s, p as any[]) as any, tx: (fn) => lite.transaction((t) => fn({ query: (s, p) => t.query(s, p as any[]) as any })) as any, script: async (s) => { await lite.exec(s); }, close: () => lite.close() };
await migrate(db, join(import.meta.dirname, '../../server/migrations'));
for (const u of ['fold', 'unfolded', 'other']) await createUser(db, u, 'test-password');
await db.query("UPDATE users SET is_admin = username IN ('fold', 'unfolded')"); // one owner for each screen size
const app = await buildApp(db, { port: 0, host: '', databaseUrl: '', dataDir: mkdtempSync(join(tmpdir(), 'goto-e2e-')), webDir: join(import.meta.dirname, '../dist'), trustProxy: false, version: 'e2e', mediaMaxBytes: 1e7 });
await app.listen({ port: 4155, host: '127.0.0.1' });
console.log('ready');
