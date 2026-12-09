import { AUDIT_STREAM, newEvent, type AccountActor, type Clock, type EventLog } from '@darkbeacon/core';
import type { AuditEventPayloads } from '@darkbeacon/shared';

/** One record per admin and map in this window: a map opens with many reads and a socket. */
export const ADMIN_VIEW_WINDOW_MS = 10 * 60_000;

/** Where the record is written: outside any open (read-only) transaction. */
export interface AdminViewTransactions {
  readonly inTransaction: boolean;
  afterCommit(hook: () => void): void;
}

/**
 * Records on the instance audit that an instance admin opened a map no access rule opens to them
 * (the read-only admin view). The record is written before the view is granted: when it cannot be
 * written, the view is refused. Within `ADMIN_VIEW_WINDOW_MS` the same admin on the same map is
 * recorded once, so one open is one line, not one per request.
 *
 * Opening a map always authorizes outside a transaction first (the map, the stream). A check
 * that runs inside one (a snapshot's read-only transaction) after the window ran out records
 * once that transaction is over instead of writing into it.
 */
export class AdminViewAudit {
  /** The last record per admin and map, and its write (concurrent reads wait for the same one). */
  private readonly recent = new Map<string, { at: number; written: Promise<void> }>();

  constructor(
    private readonly deps: {
      log: EventLog;
      clock: Clock;
      mapName: (mapId: string) => Promise<string | null>;
      transactions?: AdminViewTransactions;
      windowMs?: number;
      onError?: (error: unknown) => void;
    },
  ) {}

  async record(admin: AccountActor, mapId: string): Promise<void> {
    const now = this.deps.clock.now();
    const key = `${admin.id}|${mapId}`;
    const last = this.recent.get(key);
    if (last && now - last.at < this.window) return last.written;
    this.forgetOld(now);
    const transactions = this.deps.transactions;
    if (transactions?.inTransaction) {
      this.recent.set(key, { at: now, written: Promise.resolve() });
      transactions.afterCommit(() => {
        this.write(admin, mapId, now).catch((error: unknown) => {
          this.recent.delete(key);
          this.deps.onError?.(error);
        });
      });
      return;
    }
    const written = this.write(admin, mapId, now);
    this.recent.set(key, { at: now, written });
    try {
      await written;
    } catch (error) {
      if (this.recent.get(key)?.written === written) this.recent.delete(key);
      throw error;
    }
  }

  private get window(): number {
    return this.deps.windowMs ?? ADMIN_VIEW_WINDOW_MS;
  }

  private async write(admin: AccountActor, mapId: string, now: number): Promise<void> {
    const data: AuditEventPayloads['admin.map_viewed'] = {
      mapId,
      name: (await this.deps.mapName(mapId)) ?? '',
    };
    await this.deps.log.append([
      newEvent({
        stream: AUDIT_STREAM,
        type: 'admin.map_viewed',
        actor: { kind: 'account', id: admin.id },
        data,
        occurredAt: now,
      }),
    ]);
  }

  private forgetOld(now: number): void {
    if (this.recent.size < 1000) return;
    for (const [key, { at }] of this.recent) if (now - at >= this.window) this.recent.delete(key);
  }
}
