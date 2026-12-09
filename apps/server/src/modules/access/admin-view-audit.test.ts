import { describe, expect, it } from 'vitest';
import {
  AUDIT_STREAM,
  ManualClock,
  type AccountActor,
  type DomainEvent,
  type EventLog,
  type NewEvent,
} from '@darkbeacon/core';
import { ADMIN_VIEW_WINDOW_MS, AdminViewAudit } from './admin-view-audit.js';

class Log implements EventLog {
  readonly events: DomainEvent[] = [];
  failing = false;
  append(events: readonly NewEvent[]) {
    if (this.failing) return Promise.reject(new Error('database down'));
    const stored = events.map((e) => ({ ...e, seq: this.events.length + 1, v: 1 as const }));
    this.events.push(...stored);
    return Promise.resolve(stored);
  }
  readSince = () => Promise.resolve([]);
  headSeq = () => Promise.resolve(0);
  oldestSeq = () => Promise.resolve(null);
  prune = () => Promise.resolve(0);
}

const admin: AccountActor = { kind: 'account', id: 'boss', instanceRole: 'admin' };

describe('AdminViewAudit', () => {
  const setup = () => {
    const log = new Log();
    const clock = new ManualClock(1_000);
    const hooks: Array<() => void> = [];
    const transactions = { inTransaction: false, afterCommit: (hook: () => void) => hooks.push(hook) };
    const errors: unknown[] = [];
    const audit = new AdminViewAudit({
      log,
      clock,
      transactions,
      mapName: (mapId) => Promise.resolve(mapId === 'm1' ? 'Home chain' : null),
      onError: (e) => errors.push(e),
    });
    return { log, clock, hooks, transactions, errors, audit };
  };

  it('writes who opened which map and when, once per open', async () => {
    const { log, clock, audit } = setup();
    await Promise.all([audit.record(admin, 'm1'), audit.record(admin, 'm1'), audit.record(admin, 'm1')]);
    expect(log.events).toHaveLength(1);
    expect(log.events[0]).toMatchObject({
      stream: AUDIT_STREAM,
      type: 'admin.map_viewed',
      actor: { kind: 'account', id: 'boss' },
      data: { mapId: 'm1', name: 'Home chain' },
      occurredAt: 1_000,
    });
    // Another map, another admin: their own lines.
    await audit.record(admin, 'm2');
    await audit.record({ ...admin, id: 'other' }, 'm1');
    expect(log.events).toHaveLength(3);
    // Opened again later: a new line.
    clock.advance(ADMIN_VIEW_WINDOW_MS);
    await audit.record(admin, 'm1');
    expect(log.events).toHaveLength(4);
  });

  it('fails the view when the line cannot be written, and tries again next time', async () => {
    const { log, audit } = setup();
    log.failing = true;
    const first = audit.record(admin, 'm1');
    const second = audit.record(admin, 'm1');
    await expect(first).rejects.toThrow('database down');
    await expect(second).rejects.toThrow('database down');
    log.failing = false;
    await audit.record(admin, 'm1');
    expect(log.events).toHaveLength(1);
  });

  it('never writes into an open transaction: it records once that one is over', async () => {
    const { log, hooks, transactions, audit } = setup();
    transactions.inTransaction = true;
    await audit.record(admin, 'm1');
    expect(log.events).toHaveLength(0);
    transactions.inTransaction = false;
    hooks.forEach((hook) => hook());
    await expect.poll(() => log.events.length).toBe(1);
  });
});
