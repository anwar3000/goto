import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Query { query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> }
export interface Db extends Query {
  tx<T>(fn: (q: Query) => Promise<T>): Promise<T>;
  /** Runs a script of several statements. */
  script(sql: string): Promise<void>;
  close(): Promise<void>;
}

// bigint columns hold counters and epoch milliseconds, all far below 2^53
pg.types.setTypeParser(20, Number);

export function pgDb(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  pool.on('error', (e) => console.error('database connection lost:', e.message));
  return {
    query: (s, p) => pool.query(s, p as any[]) as any,
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const r = await fn({ query: (s, p) => c.query(s, p as any[]) as any });
        await c.query('COMMIT');
        return r;
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    },
    async script(s) { await pool.query(s); },
    close: () => pool.end(),
  };
}

export async function migrate(db: Db, dir: string, log: (m: string) => void = () => {}): Promise<void> {
  await db.script('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    // One script, one transaction: a failed migration leaves nothing behind.
    await db.script(`BEGIN;\n${await readFile(join(dir, f), 'utf8')}\nINSERT INTO schema_migrations (name) VALUES ('${f}');\nCOMMIT;`)
      .catch(async (e) => { await db.script('ROLLBACK').catch(() => {}); throw new Error(`Migration ${f} failed: ${e.message}`); });
    log(`applied ${f}`);
  }
}
