import { describe, expect, it } from 'vitest';
import { ClientMessage } from '../protocol.js';
import { PresenceActivity, PresenceEditing } from './presence.js';

describe('presence a client sends', () => {
  it('says what it changes from a known set: no free text after the verb (RT-6)', () => {
    const target = { kind: 'system', id: '31000005' } as const;
    expect(PresenceActivity.parse({ verb: 'editing', target, label: 'note' }).label).toBe('note');
    expect(PresenceActivity.parse({ verb: 'editing', target, label: 'ABC-123' }).label).toBe('ABC-123');
    // Free text, or a system's name from an older client, is dropped; the message still counts.
    for (const label of ['fleet is leaving, x up', 'J014348', 'abc-123', '<b>hi</b>'])
      expect(PresenceActivity.parse({ verb: 'editing', target, label })).toEqual({ verb: 'editing', target });
    const message = ClientMessage.parse({
      op: 'presence',
      stream: 'map:m',
      state: { activity: { verb: 'editing', target, label: 'Your map is gone' } },
    });
    expect(message).toMatchObject({ state: { activity: { verb: 'editing', target } } });
    expect(PresenceActivity.safeParse({ verb: 'waving' }).success).toBe(false);
  });

  it('names what it has open by id and field name only', () => {
    expect(PresenceEditing.parse({ kind: 'system', id: '31000005', field: 'status' })).toEqual({
      kind: 'system',
      id: '31000005',
      field: 'status',
    });
    expect(PresenceEditing.safeParse({ kind: 'system', id: 'x y' }).success).toBe(false);
    expect(PresenceEditing.safeParse({ kind: 'map', id: 'm1', field: 'hello there' }).success).toBe(false);
    expect(
      PresenceActivity.safeParse({ verb: 'moving', target: { kind: 'connection', id: 'a b' } }).success,
    ).toBe(false);
  });
});
