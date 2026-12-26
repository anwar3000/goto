import type { Rec, TrackPoint } from '@goto/shared';

export interface StoredRec extends Rec { dirty: boolean }

/** What GoTo needs from a device's storage. IndexedDB on the web, SQLite on Android. */
export interface LocalDb {
  all(): Promise<StoredRec[]>;
  put(recs: StoredRec[]): Promise<void>;
  dirty(limit: number): Promise<StoredRec[]>;
  /** Marks records as uploaded, unless they were edited again in the meantime. */
  clean(recs: { type: string; id: string; updatedAt: number }[]): Promise<void>;
  addPoints(trackId: string, points: TrackPoint[], synced: boolean): Promise<void>;
  points(trackId: string): Promise<TrackPoint[]>;
  pointCount(trackId: string): Promise<number>;
  unsyncedPoints(limit: number): Promise<{ trackId: string; points: TrackPoint[] } | null>;
  pointsSynced(trackId: string, times: number[]): Promise<void>;
  deletePoints(trackId: string): Promise<void>;
  putBlob(id: string, blob: Blob, synced: boolean): Promise<void>;
  getBlob(id: string): Promise<Blob | null>;
  deleteBlob(id: string): Promise<void>;
  unsyncedBlobs(): Promise<string[]>;
  blobSynced(id: string): Promise<void>;
  pending(): Promise<{ records: number; points: number; blobs: number }>;
  /** Queues everything again, for a server that was rebuilt or restored. */
  markAllDirty(): Promise<void>;
  clear(): Promise<void>;
  getKv<T>(k: string): Promise<T | undefined>;
  setKv(k: string, v: unknown): Promise<void>;
}
