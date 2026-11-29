import { describe, expect, it } from 'vitest';
import {
  DOCK_STRUCTURE_TYPES,
  DOCK_STRUCTURES,
  dockStructureOf,
  JumpPlanRequest,
  JumpSystemRefDto,
} from './jumps.js';
import { StructureSystemsQuery } from './known-structures.js';
import { STRUCTURE_TYPES } from './structures.js';

describe('where jump-drive pilots land', () => {
  it('groups every Upwell type one docks at once, faction Fortizars and the Palatine Keepstar too', () => {
    const ids = DOCK_STRUCTURES.flatMap((k) => DOCK_STRUCTURE_TYPES[k]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort((a, b) => a - b)).toEqual(
      Object.keys(STRUCTURE_TYPES)
        .map(Number)
        .sort((a, b) => a - b),
    );
    expect(dockStructureOf(40340)).toBe('keepstar');
    expect(dockStructureOf(47514)).toBe('fortizar');
    expect(dockStructureOf(35836)).toBe('other');
    // Ansiblex gates and cyno beacons are no place to dock.
    expect(dockStructureOf(35841)).toBeNull();
    expect(dockStructureOf(35840)).toBeNull();
  });

  it('plans without docks and lands anywhere by default, as requests made before them', () => {
    const request = JumpPlanRequest.parse({ shipTypeId: 28850, origin: 30002647, destination: 30005035 });
    expect(request).toMatchObject({ preferStations: true, docks: [] });
    const ref = JumpSystemRefDto.parse({ id: 1, name: 'A', security: -0.1, region: 'R', station: false });
    expect(ref.dock).toBeNull();
    expect(() =>
      JumpPlanRequest.parse({ shipTypeId: 1, origin: 1, destination: 2, docks: Array(6001).fill(1) }),
    ).toThrow();
  });

  it('reads the asked types as a list of type ids', () => {
    expect(StructureSystemsQuery.parse({ types: '35834,40340' })).toEqual({ types: [35834, 40340] });
    expect(StructureSystemsQuery.safeParse({ types: '' }).success).toBe(false);
    expect(StructureSystemsQuery.safeParse({ types: 'keepstar' }).success).toBe(false);
  });
});
