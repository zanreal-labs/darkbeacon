import { describe, expect, it } from 'vitest';
import type { StoredEvent } from './entries.js';
import type { AuditRecord } from './record.js';
import { scanRanking } from './scan-ranking.js';

let seq = 0;
function sig(
  type: 'signature.added' | 'signature.updated',
  who: { characterId: number; name: string } | null,
  group: string,
  options: { diff?: AuditRecord['diff']; revertOf?: string; channel?: 'web' | 'system' } = {},
): StoredEvent {
  seq += 1;
  return {
    event: {
      id: `e${seq}`,
      seq,
      stream: 'map:m',
      type,
      occurredAt: 1000 + seq,
      actor: { kind: 'account', id: 'a' },
      data: { id: `s${seq}`, group },
      v: 1,
    },
    audit: {
      actor: {
        kind: 'account',
        id: `acc-${who?.characterId ?? 0}`,
        accountId: `acc-${who?.characterId ?? 0}`,
        accountName: 'Account',
        characterId: who?.characterId ?? null,
        characterName: who?.name ?? null,
      },
      channel: { kind: options.channel ?? 'web', id: null },
      origin: null,
      op: type === 'signature.added' ? 'create' : 'update',
      entity: { kind: 'signature', id: `s${seq}` },
      diff: options.diff ?? {},
      removed: null,
      revertOf: options.revertOf ?? null,
    },
  };
}

const anna = { characterId: 1, name: 'Anna' };
const bob = { characterId: 2, name: 'Bob' };

describe('scanRanking', () => {
  it('counts wormholes identified and signatures added per character, most wormholes first', () => {
    const rows = scanRanking([
      sig('signature.added', anna, 'unknown'),
      sig('signature.added', anna, 'data'),
      sig('signature.added', bob, 'wormhole'),
      sig('signature.updated', bob, 'wormhole', {
        diff: { group: { before: 'unknown', after: 'wormhole' } },
      }),
      sig('signature.updated', anna, 'wormhole', {
        diff: { group: { before: 'unknown', after: 'wormhole' } },
      }),
    ]);
    expect(rows).toEqual([
      { accountId: 'acc-2', characterId: 2, name: 'Bob', wormholes: 2, signatures: 1 },
      { accountId: 'acc-1', characterId: 1, name: 'Anna', wormholes: 1, signatures: 2 },
    ]);
  });

  it('does not count edits of a wormhole that was one already', () => {
    const rows = scanRanking([
      sig('signature.updated', anna, 'wormhole', { diff: { type: { before: null, after: 'B274' } } }),
      sig('signature.updated', anna, 'wormhole', {
        diff: { group: { before: 'wormhole', after: 'wormhole' } },
      }),
    ]);
    expect(rows).toEqual([]);
  });

  it('leaves out reverts, imports and changes without a person', () => {
    const rows = scanRanking([
      sig('signature.added', anna, 'wormhole', { revertOf: 'e0' }),
      sig('signature.added', anna, 'wormhole', { channel: 'system' }),
      sig('signature.added', null, 'wormhole'),
    ]);
    expect(rows).toEqual([
      { accountId: 'acc-0', characterId: null, name: 'Account', wormholes: 1, signatures: 1 },
    ]);
  });
});
