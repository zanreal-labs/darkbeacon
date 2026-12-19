import { describe, expect, it } from 'vitest';
import type { MyTrackingDto } from '@darkbeacon/shared';
import { onlineCharacterIds } from './characters';

const character = (
  characterId: number,
  online: boolean | null,
  trackedOn: string[] = [],
): MyTrackingDto['characters'][number] => ({
  characterId,
  solarSystemId: null,
  shipTypeId: null,
  shipName: null,
  online,
  docked: null,
  updatedAt: null,
  trackedOn,
});

describe('onlineCharacterIds', () => {
  it('counts a character tracked on no map as maybe online, whatever it last read', () => {
    const ids = onlineCharacterIds([character(1, null), character(2, false)], new Map());
    expect([...ids]).toEqual([1, 2]);
  });

  it('trusts tracking for a tracked character', () => {
    const ids = onlineCharacterIds(
      [character(1, true, ['m']), character(2, false, ['m']), character(3, null, ['m'])],
      new Map(),
    );
    expect([...ids].sort()).toEqual([1, 3]);
  });

  it('prefers live presence over tracking', () => {
    const ids = onlineCharacterIds(
      [character(1, true, ['m']), character(2, false, ['m'])],
      new Map([
        [1, { characterId: 1, online: false }],
        [2, { characterId: 2, online: true }],
      ]),
    );
    expect([...ids]).toEqual([2]);
  });
});
