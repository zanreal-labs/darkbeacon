import type { Actor } from '@darkbeacon/core';
import type { AuditStreamCheckDto } from '@darkbeacon/shared';
import type { AuditCursor, StoredEvent } from '../domain/entries.js';

export type { AuditScope, Clock, MapAccess } from '@darkbeacon/core';

/** Names behind ids, read when an event is written (so later renames do not rewrite history). */
export interface AuditDirectory {
  account(accountId: string): Promise<{
    name: string;
    mainCharacterId: number | null;
    mainCharacterName: string | null;
  } | null>;
  character(characterId: number): Promise<{
    name: string;
    accountId: string | null;
    accountName: string | null;
  } | null>;
}

/** One part of a history: a stream (or streams by kind), optionally only some types or refs. */
export interface AuditScopeFilter {
  stream?: string;
  /** Every stream of a kind, e.g. `map:` for all maps. */
  streamPrefix?: string;
  /** Only types starting with this, e.g. `access.`. */
  typePrefix?: string;
  /** Only events found by this ref, e.g. `map:<id>`. */
  ref?: string;
}

export interface AuditFilter {
  /** OR-ed parts; at least one. */
  scopes: AuditScopeFilter[];
  /** Exact types or `prefix.*`. */
  types?: readonly string[];
  /** Every ref must match (`system:<id>`, `connection:<id>`, `account:<id>`, `character:<id>`). */
  refs?: readonly string[];
  since?: number;
}

/** Reads the event log with its audit records. */
export interface AuditStore {
  /** Newest first, strictly older than `before`. */
  page(filter: AuditFilter, before: AuditCursor | null, limit: number): Promise<StoredEvent[]>;
  find(eventId: string): Promise<StoredEvent | null>;
  /** For each given id that was reverted: the id of the (latest) reverting event. */
  revertsOf(eventIds: readonly string[]): Promise<Map<string, string>>;
  /** Events of one stream found by `ref`, oldest first (an action's changes). */
  byRef(stream: string, ref: string, limit: number): Promise<StoredEvent[]>;
  /** Events written while reverting `eventId`. */
  writtenBy(revertOf: string): Promise<StoredEvent[]>;
  /** Checks the hash chain of every stream. */
  verify(): Promise<AuditStreamCheckDto[]>;
}

/**
 * Shared by the reverts of one undo: a connection put back gets a new id, and the signatures
 * that led through it are linked to the new one.
 */
export interface RevertContext {
  /** Old connection id -> the id of the connection that replaced it. */
  connectionIds: Map<string, string>;
}

/**
 * Changes made in the same write as another one and just before it, which its revert brings
 * back too: those of `types` found by `ref`.
 */
export interface Companions {
  types: readonly string[];
  ref: string;
}

/** Undoes one kind of change; provided by the module that owns the state (mapping). */
export interface ChangeReverter {
  readonly types: readonly string[];
  /**
   * What else reverting `entry` brings back (a system's removal took its connections with it);
   * null or absent: nothing.
   */
  companions?(entry: StoredEvent): Companions | null;
  /**
   * Puts things back as they were before `entry`. Throws ConflictError when they changed since
   * (the revert would overwrite someone else's later change). Runs as `actor`, through the
   * owning module's use cases, so it is authorized and recorded like any change.
   */
  revert(actor: Actor, mapId: string, entry: StoredEvent, context?: RevertContext): Promise<void>;
}
