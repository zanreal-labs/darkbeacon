import { describe, expect, it } from 'vitest';
import type { NewEvent } from '@darkbeacon/core';
import type { Connection } from './map.js';
import { eolNotices, eolNoticeText } from './eol-notices.js';

const connection = (extra: Partial<Connection> = {}): Connection => ({
  id: 'c1',
  mapId: 'm1',
  source: 31000001,
  target: 31000002,
  type: 'wormhole',
  timeStatus: 'normal',
  massStatus: 'fresh',
  shipSize: 'large',
  massSaved: false,
  dangerous: false,
  bubbled: 'none',
  eolAt: null,
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});

const updated = (next: Connection, before: Connection): NewEvent => ({
  id: 'e',
  stream: 'map:m1',
  type: 'connection.updated',
  occurredAt: 0,
  actor: { kind: 'account', id: 'alice' },
  data: next,
  before,
});

describe('EOL notices', () => {
  it('tells each pilot who set it once, for the change into EOL and into critical mass', () => {
    const by = { notifyEolBy: ['bob', 'mia', 'bob'] };
    const notices = eolNotices([
      updated(connection({ ...by, timeStatus: 'eol', massStatus: 'critical' }), connection(by)),
    ]);
    expect(notices.map((n) => [n.what, n.accountId])).toEqual([
      ['eol', 'bob'],
      ['eol', 'mia'],
      ['critical', 'bob'],
      ['critical', 'mia'],
    ]);
  });

  it('tells nobody when nothing changed into EOL, nobody set it, or it is being set', () => {
    const by = { notifyEolBy: ['bob'] };
    expect(
      eolNotices([
        // Already EOL: the same state again.
        updated(connection({ ...by, timeStatus: 'eol' }), connection({ ...by, timeStatus: 'eol' })),
        // Nobody asked.
        updated(connection({ timeStatus: 'eol' }), connection()),
        // Setting it on a hole that is EOL already.
        updated(connection({ ...by, timeStatus: 'eol' }), connection({ timeStatus: 'eol' })),
        // Back to normal.
        updated(connection(by), connection({ ...by, timeStatus: 'eol' })),
      ]),
    ).toEqual([]);
  });

  it('says it with the systems’ names, without dots or ellipses', () => {
    const [eol] = eolNotices([
      updated(connection({ notifyEolBy: ['bob'], timeStatus: 'eol' }), connection({ notifyEolBy: ['bob'] })),
    ]);
    const name = (id: number) => (id === 31000001 ? 'J100001' : 'J100002');
    expect(eolNoticeText(eol!, name)).toEqual({
      title: 'End of life: J100001 ↔ J100002',
      body: 'Less than 4 hours left.',
    });
    expect(eolNoticeText({ ...eol!, what: 'critical' }, name).title).toBe('Critical mass: J100001 ↔ J100002');
  });
});
