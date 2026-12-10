import { describe, expect, it } from 'vitest';
import { ManualClock, type Actor, type MapAccess, type MapRole } from '@darkbeacon/core';
import {
  ALERT_PRESETS_MAX,
  DEFAULT_ALERT_PRESETS,
  type AlertPresetDto,
  type PingRoles,
} from '@darkbeacon/shared';
import type { AlertPresetRepository } from '../ports/alert-presets.js';
import { AlertPresets } from './alert-presets.js';

class MemoryPresets implements AlertPresetRepository {
  rows: AlertPresetDto[] = [];
  async list(mapId: string) {
    return this.rows.filter((r) => r.mapId === mapId);
  }
  async find(mapId: string, id: string) {
    return this.rows.find((r) => r.mapId === mapId && r.id === id) ?? null;
  }
  async insert(p: AlertPresetDto) {
    this.rows.push(p);
  }
  async update(p: AlertPresetDto) {
    this.rows = this.rows.map((r) => (r.id === p.id ? p : r));
  }
  async remove(mapId: string, id: string) {
    this.rows = this.rows.filter((r) => !(r.mapId === mapId && r.id === id));
  }
  seeded = new Set<string>();
  async isSeeded(mapId: string) {
    return this.seeded.has(mapId);
  }
  async markSeeded(mapId: string) {
    // As the database does it: a yield, then an insert that only one caller wins.
    await Promise.resolve();
    if (this.seeded.has(mapId)) return false;
    this.seeded.add(mapId);
    return true;
  }
}

const account = (id: string): Actor => ({ kind: 'account', id, instanceRole: 'user' });

function setup(pings: Record<string, PingRoles> = {}, fcs: string[] = []) {
  const roles: Record<string, Record<string, MapRole>> = {
    alice: { m1: 'member' },
    vera: { m1: 'viewer' },
    mo: { m1: 'manager', m2: 'member' },
    ada: { m1: 'admin' },
  };
  const access: MapAccess = {
    roleOf: async (actor, mapId) => roles[actor.id]?.[mapId] ?? null,
    mapsFor: async () => [],
  };
  const presets = new MemoryPresets();
  const clock = new ManualClock(1000);
  return {
    presets,
    clock,
    use: new AlertPresets({
      presets,
      access,
      clock,
      pingRoles: async (mapId) => pings[mapId] ?? null,
      isFc: async (actor) => fcs.includes(actor.id),
    }),
  };
}

const hostiles = {
  title: 'Hostiles in {system}',
  message: '',
  level: 'strategic' as const,
  requiresSystem: true,
};

describe('ping presets', () => {
  it('are shared by the map: one member adds, every member reads, changes and removes them', async () => {
    const { use, clock } = setup();
    const made = await use.create(account('alice'), 'm1', hostiles);
    expect(made).toMatchObject({ mapId: 'm1', ...hostiles, createdAt: 1000, updatedAt: 1000 });
    expect(await use.list(account('mo'), 'm1')).toEqual([made]);

    clock.advance(500);
    const changed = await use.update(account('mo'), 'm1', made.id, {
      ...hostiles,
      title: 'Neuts in {system}',
    });
    expect(changed).toMatchObject({
      id: made.id,
      title: 'Neuts in {system}',
      createdAt: 1000,
      updatedAt: 1500,
    });
    await use.remove(account('alice'), 'm1', made.id);
    expect(await use.list(account('alice'), 'm1')).toEqual([]);
  });

  it('are kept per map and refused to those who may not alert it', async () => {
    const { use } = setup();
    await use.create(account('alice'), 'm1', hostiles);
    expect((await use.list(account('mo'), 'm2')).map((p) => p.title)).toEqual(
      DEFAULT_ALERT_PRESETS.map((p) => p.title),
    );
    // A viewer cannot send alerts, so presets are not theirs to read or change.
    await expect(use.list(account('vera'), 'm1')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(use.create(account('vera'), 'm1', hostiles)).rejects.toMatchObject({ code: 'forbidden' });
    // Someone without access learns nothing of the map.
    await expect(use.list(account('zed'), 'm1')).rejects.toMatchObject({ code: 'not_found' });
    await expect(use.list(null, 'm1')).rejects.toMatchObject({ code: 'unauthenticated' });
    // A preset of another map is not found through this one.
    const other = await use.create(account('mo'), 'm2', hostiles);
    await expect(use.remove(account('alice'), 'm1', other.id)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('starts every map with the three default presets, once: removed ones stay removed', async () => {
    const { use, presets } = setup();
    const first = await use.list(account('alice'), 'm1');
    expect(first.map((p) => [p.title, p.level, p.requiresSystem])).toEqual([
      ['Hostiles in {system}', 'strategic', true],
      ['Form up in {system}', 'peacetime', true],
      ['Rolling the static', 'peacetime', false],
    ]);
    expect(await use.list(account('mo'), 'm1')).toEqual(first);

    await use.remove(account('alice'), 'm1', first[1]!.id);
    for (const p of [first[0]!, first[2]!]) await use.remove(account('alice'), 'm1', p.id);
    expect(await use.list(account('alice'), 'm1')).toEqual([]);
    expect(presets.rows).toEqual([]);
  });

  it('adds the defaults once when two first reads race', async () => {
    const { use, presets } = setup();
    const [a, b] = await Promise.all([use.list(account('alice'), 'm1'), use.list(account('mo'), 'm1')]);
    expect(presets.rows).toHaveLength(DEFAULT_ALERT_PRESETS.length);
    expect(Math.max(a.length, b.length)).toBe(DEFAULT_ALERT_PRESETS.length);
  });

  it('marks a map that has presets of its own without adding the defaults', async () => {
    const { use, presets } = setup();
    const own = await use.create(account('alice'), 'm1', hostiles);
    expect(await use.list(account('alice'), 'm1')).toEqual([own]);
    expect(presets.seeded.has('m1')).toBe(true);
    await use.remove(account('alice'), 'm1', own.id);
    expect(await use.list(account('alice'), 'm1')).toEqual([]);
  });

  it('are kept by whoever may ping the map, as its admins chose', async () => {
    const { use } = setup({ m1: { send: 'manager' } });
    await expect(use.list(account('alice'), 'm1')).rejects.toMatchObject({
      code: 'forbidden',
      message: 'Only managers and admins may ping this map',
    });
    await expect(use.create(account('alice'), 'm1', hostiles)).rejects.toMatchObject({ code: 'forbidden' });
    expect(await use.list(account('mo'), 'm1')).toHaveLength(DEFAULT_ALERT_PRESETS.length);
    await use.create(account('ada'), 'm1', hostiles);
  });

  it('are kept by FCs from member up, never by an FC who only views the map (REST-ACL-8)', async () => {
    const { use } = setup({ m1: { send: 'manager' } }, ['alice', 'vera']);
    // Alice is a member and an FC: under "managers and admins" she still keeps presets.
    await use.create(account('alice'), 'm1', hostiles);
    // Vera only views the map: being an FC does not let her read or change them.
    await expect(use.list(account('vera'), 'm1')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(use.create(account('vera'), 'm1', hostiles)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it(`keeps at most ${ALERT_PRESETS_MAX} on a map`, async () => {
    const { use } = setup();
    for (let i = 0; i < ALERT_PRESETS_MAX; i++)
      await use.create(account('alice'), 'm1', { ...hostiles, title: `P${i}` });
    await expect(use.create(account('alice'), 'm1', hostiles)).rejects.toMatchObject({ code: 'conflict' });
  });
});
