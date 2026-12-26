import { resolve } from 'node:path';

export interface Config {
  port: number; host: string; databaseUrl: string; dataDir: string; webDir: string | null;
  username?: string; password?: string; trustProxy: string | boolean; version: string; mediaMaxBytes: number;
}

export function loadConfig(env = process.env): Config {
  const databaseUrl = env.DATABASE_URL ??
    (env.POSTGRES_PASSWORD ? `postgres://goto:${encodeURIComponent(env.POSTGRES_PASSWORD)}@${env.POSTGRES_HOST ?? 'db'}:5432/goto` : '');
  if (!databaseUrl) throw new Error('Set DATABASE_URL (or POSTGRES_PASSWORD) before starting the server.');
  return {
    port: Number(env.PORT ?? 4055), host: env.HOST ?? '0.0.0.0', databaseUrl,
    dataDir: resolve(env.DATA_DIR ?? './data'), webDir: env.WEB_DIR ? resolve(env.WEB_DIR) : null,
    username: env.GOTO_USERNAME, password: env.GOTO_PASSWORD,
    trustProxy: env.TRUST_PROXY ?? 'loopback,uniquelocal', version: env.APP_VERSION ?? 'dev',
    mediaMaxBytes: Number(env.MEDIA_MAX_MB ?? 25) * 1024 * 1024,
  };
}
