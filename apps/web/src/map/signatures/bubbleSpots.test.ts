import { describe, expect, it } from 'vitest';
import type { ConnectionDto, SignatureDto } from '@darkbeacon/shared';
import { bubbleSpots } from './bubbleSpots';

const conn = (id: string, source: number, target: number) => ({ id, source, target }) as ConnectionDto;
const sig = (id: string, solarSystemId: number, extra: Partial<SignatureDto> = {}) =>
  ({
    id,
    eveId: `${id.toUpperCase()}-001`,
    solarSystemId,
    connectionId: null,
    bubbled: true,
    ...extra,
  }) as SignatureDto;

const connections = new Map(
  [conn('a', 1, 10), conn('b', 1, 11), conn('c', 12, 1)].map((c) => [c.id, c] as const),
);

describe('bubbleSpots', () => {
  it('puts a linked hole on its own connection, at the end of the system it was scanned in', () => {
    const { onEdges, atNodes } = bubbleSpots(
      [
        sig('s1', 1, { connectionId: 'b' }),
        sig('s2', 1, { connectionId: 'c' }),
        sig('s3', 10, { connectionId: 'a' }),
      ],
      connections,
    );
    expect([...onEdges.keys()].sort()).toEqual(['a', 'b', 'c']);
    expect(onEdges.get('b')).toEqual({
      source: [{ signatureId: 's1', eveId: 'S1-001', leadsTo: 11 }],
      target: [],
    });
    // The connection c runs 12 -> 1: system 1 is its target end.
    expect(onEdges.get('c')).toEqual({
      source: [],
      target: [{ signatureId: 's2', eveId: 'S2-001', leadsTo: 12 }],
    });
    expect(onEdges.get('a')!.target).toHaveLength(1);
    expect(onEdges.get('a')!.source).toHaveLength(0);
    expect(atNodes.size).toBe(0);
  });

  it('keeps the node marker for holes without a connection, or whose connection is not on the map or elsewhere', () => {
    const { onEdges, atNodes } = bubbleSpots(
      [sig('s1', 1), sig('s2', 2, { connectionId: 'gone' }), sig('s3', 3, { connectionId: 'a' })],
      connections,
    );
    expect(onEdges.size).toBe(0);
    expect([...atNodes].sort()).toEqual([1, 2, 3]);
  });

  it('ignores signatures that are not bubbled', () => {
    const { onEdges, atNodes } = bubbleSpots(
      [sig('s1', 1, { connectionId: 'a', bubbled: false })],
      connections,
    );
    expect(onEdges.size + atNodes.size).toBe(0);
  });
});
