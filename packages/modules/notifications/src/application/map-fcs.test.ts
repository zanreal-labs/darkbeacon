import { describe, expect, it } from 'vitest';
import { ManualClock, type Actor, type MapAccess, type MapRole } from '@darkbeacon/core';
import type { MapFcDto, MapFcSubjectKind } from '@darkbeacon/shared';
import type { MapFcRepository } from '../ports/map-fcs.js';
import { MapFcs } from './map-fcs.js';

class MemoryFcs implements MapFcRepository {
  rows: MapFcDto[] = [];
  async list(mapId: string) {
    return this.rows.filter((r) => r.mapId === mapId);
  }
  async add(fc: MapFcDto) {
    this.rows = [...this.rows.filter((r) => !same(r, fc.mapId, fc.subjectKind, fc.subjectId)), fc];
  }
  async remove(mapId: string, kind: MapFcSubjectKind, id: string) {
    this.rows = this.rows.filter((r) => !same(r, mapId, kind, id));
  }
}
const same = (r: MapFcDto, mapId: string, kind: string, id: string) =>
  r.mapId === mapId && r.subjectKind === kind && r.subjectId === id;

const account = (id: string): Actor => ({ kind: 'account', id, instanceRole: 'user' });

function setup() {
  const roles: Record<string, MapRole> = { ada: 'admin', mo: 'manager', tom: 'member', vera: 'viewer' };
  const access: MapAccess = {
    roleOf: async (actor) => roles[actor.id] ?? null,
    mapsFor: async () => [],
  };
  const characters: Record<string, number[]> = { tom: [2112, 2113], vera: [3001] };
  const fcs = new MemoryFcs();
  return {
    fcs,
    use: new MapFcs({
      fcs,
      access,
      clock: new ManualClock(1000),
      charactersOf: async (id) => characters[id] ?? [],
    }),
  };
}

describe("a map's FCs", () => {
  it("are named by the map's admins, by character or account, and everyone on the map sees them", async () => {
    const { use } = setup();
    await use.add(account('ada'), 'm1', { subjectKind: 'character', subjectId: '2113', name: 'Tom Alt' });
    await use.add(account('ada'), 'm1', { subjectKind: 'account', subjectId: 'vera', name: 'Vera' });
    expect((await use.list(account('vera'), 'm1')).map((f) => f.name)).toEqual(['Tom Alt', 'Vera']);
    await expect(
      use.add(account('mo'), 'm1', { subjectKind: 'account', subjectId: 'mo', name: 'Mo' }),
    ).rejects.toMatchObject({ code: 'forbidden', message: "Only the map's admins name its FCs" });
    await expect(use.list(account('zed'), 'm1')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('makes an account an FC through one of its characters, or itself, until removed', async () => {
    const { use } = setup();
    expect(await use.isFc(account('tom'), 'm1')).toBe(false);
    await use.add(account('ada'), 'm1', { subjectKind: 'character', subjectId: '2113', name: 'Tom Alt' });
    await use.add(account('ada'), 'm1', { subjectKind: 'account', subjectId: 'vera', name: 'Vera' });
    expect(await use.isFc(account('tom'), 'm1')).toBe(true);
    expect(await use.isFc(account('vera'), 'm1')).toBe(true);
    expect(await use.isFc(account('mo'), 'm1')).toBe(false);
    // Per map.
    expect(await use.isFc(account('tom'), 'm2')).toBe(false);
    await use.remove(account('ada'), 'm1', 'character', '2113');
    expect(await use.isFc(account('tom'), 'm1')).toBe(false);
  });
});
