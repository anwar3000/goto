import { isNative } from '../native.ts';
import { openIdb } from './idb.ts';
import { openSqlite } from './sqlite.ts';
import type { LocalDb } from './types.ts';
export type { LocalDb, StoredRec } from './types.ts';

let instance: LocalDb;
export async function openDb(): Promise<LocalDb> { return (instance ??= isNative ? openSqlite() : await openIdb()); }
export const db = (): LocalDb => instance;
export const useDb = (d: LocalDb) => { instance = d; };
