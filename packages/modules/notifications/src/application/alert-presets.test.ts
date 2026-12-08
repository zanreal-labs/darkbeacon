import { describe, expect, it } from 'vitest';
import { ManualClock, type Actor, type MapAccess, type MapRole } from '@darkbeacon/core';
import { ALERT_PRESETS_MAX, type AlertPresetDto } from '@darkbeacon/shared';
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
}

const account = (id: string): Actor => ({ kind: 'account', id, instanceRole: 'user' });

function setup() {
  const roles: Record<string, Record<string, MapRole>> = {
    alice: { m1: 'member' },
    vera: { m1: 'viewer' },
    mo: { m1: 'manager', m2: 'member' },
  };
  const access: MapAccess = {
    roleOf: async (actor, mapId) => roles[actor.id]?.[mapId] ?? null,
    mapsFor: async () => [],
  };
  const presets = new MemoryPresets();
  const clock = new ManualClock(1000);
  return { presets, clock, use: new AlertPresets({ presets, access, clock }) };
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
    expect(await use.list(account('mo'), 'm2')).toEqual([]);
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

  it(`keeps at most ${ALERT_PRESETS_MAX} on a map`, async () => {
    const { use } = setup();
    for (let i = 0; i < ALERT_PRESETS_MAX; i++)
      await use.create(account('alice'), 'm1', { ...hostiles, title: `P${i}` });
    await expect(use.create(account('alice'), 'm1', hostiles)).rejects.toMatchObject({ code: 'conflict' });
  });
});
