import type { PackedPoint, Rec } from './types.ts';

export interface SyncRequest { deviceId: string; since: number; changes: Rec[] }
export interface SyncResponse {
  /** Highest server revision included in this response; send it back as `since`. */
  rev: number;
  more: boolean;
  /** ids ("type:id") the server stored or already had */
  accepted: string[];
  /** Newer server copies of records we tried to overwrite. The losing version is kept in sync_conflicts. */
  conflicts: Rec[];
  changes: Rec[];
}
export interface PointsRequest { trackId: string; points: PackedPoint[] }

export const recKey = (r: { type: string; id: string }) => `${r.type}:${r.id}`;

/** Edits always move a record's clock forward, even on a device whose clock runs slow. */
export const nextStamp = (prev: number | undefined, now = Date.now()) => Math.max(now, (prev ?? 0) + 1);

/** Should a copy from the server replace what this device holds? */
export function remoteWins(local: { updatedAt: number; dirty: boolean } | undefined, remote: { updatedAt: number }): boolean {
  return !local || !local.dirty || remote.updatedAt > local.updatedAt;
}
