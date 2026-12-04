import { describe, expect, it } from 'vitest';
import type { KnownStructureDto, StructureDto, StructureStatusDto } from '@darkbeacon/shared';
import { replacedByEve, timeLeft } from './StructureStatus';

const STATUS: StructureStatusDto = {
  fuelExpires: 2_000_000,
  state: 'shield_vulnerable',
  stateTimerStart: null,
  stateTimerEnd: null,
  reinforceHour: 19,
  services: [],
  unanchorsAt: null,
  readAt: 1_000,
};

const eve = (id: number, name: string, ownerId: number, status: StructureStatusDto | null = STATUS) =>
  ({
    id,
    name,
    solarSystemId: 31001269,
    typeId: 35835,
    typeName: 'Athanor',
    source: 'access',
    owner: { id: ownerId, name: `Corp ${ownerId}`, ticker: 'C' },
    status: status ?? undefined,
  }) as KnownStructureDto;

const noted = (id: string, name: string, owner: StructureDto['owner']) =>
  ({ id, name, typeId: 35835, typeName: 'Athanor', owner }) as StructureDto;

describe('noted structures EVE stands in for', () => {
  it('replaces a note with the same name and owner by the reading from EVE', () => {
    const replaced = replacedByEve(
      [
        noted('a', 'Whatever Fab', { id: 98742726, name: 'Whatever Bay', ticker: 'W BAY' }),
        noted('b', 'whatever bay', { id: null, name: 'corp 98742726', ticker: null }),
        noted('c', 'Whatever Fab', { id: 1, name: 'Someone else', ticker: null }),
        noted('d', 'Whatever Fab', null),
        noted('e', 'Other', { id: 98742726, name: 'Whatever Bay', ticker: null }),
      ],
      [
        eve(1, 'J164751 - Whatever Fab', 98742726),
        eve(2, 'J164751 - Whatever Bay', 98742726),
        eve(3, 'J164751 - Other', 98742726, null),
      ],
      'J164751',
    );
    // Same owner by id or by name; no owner, another owner or no reading from EVE: the note stays.
    expect([...replaced].sort()).toEqual(['a', 'b']);
  });

  it('writes time left short', () => {
    expect(timeLeft(3 * 86_400_000 + 4 * 3_600_000)).toBe('3d 4h');
    expect(timeLeft(5 * 3_600_000 + 20 * 60_000)).toBe('5h 20m');
    expect(timeLeft(-5)).toBe('0m');
  });
});
