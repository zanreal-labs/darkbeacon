import type { Signature } from '../domain/map.js';

export interface SignatureRepository {
  listForMap(mapId: string): Promise<Signature[]>;
  listForSystem(mapId: string, solarSystemId: number): Promise<Signature[]>;
  findById(mapId: string, id: string): Promise<Signature | null>;
  /**
   * `restoredAt`: the signature is put back after a removal (an undo); its fields count as written
   * then, so maps merging this one take it over their tombstone.
   */
  insert(signature: Signature, options?: { restoredAt?: number }): Promise<void>;
  /** Several new ones at once (a probe scanner paste): one statement instead of one per signature. */
  insertMany(signatures: readonly Signature[]): Promise<void>;
  /** `written`: fields that count as changed now even when their value stays (see `UpdateOptions`). */
  update(signature: Signature, options?: { written?: readonly string[] }): Promise<void>;
  /** Moves `seenAt` forward without changing anything else (seen again in a scan, unchanged). */
  touch(mapId: string, ids: readonly string[], at: number): Promise<void>;
  delete(mapId: string, id: string): Promise<void>;
  /** Signatures neither changed nor seen again since before `before` (epoch ms), of every map. */
  listUpdatedBefore(before: number): Promise<Signature[]>;
}
