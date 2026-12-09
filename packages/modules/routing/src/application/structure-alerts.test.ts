import { describe, expect, it } from 'vitest';
import { ManualClock } from '@darkbeacon/core';
import type { StructureStatusDto } from '@darkbeacon/shared';
import {
  StructureAlerts,
  worthTelling,
  type StructureAlertState,
  type StructureNotice,
} from './structure-alerts.js';
import type { CorporationStructure } from './structure-status.js';

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const fine = (patch: Partial<StructureStatusDto> = {}): StructureStatusDto => ({
  fuelExpires: NOW + 30 * DAY,
  state: 'shield_vulnerable',
  stateTimerStart: null,
  stateTimerEnd: null,
  reinforceHour: 19,
  services: [],
  unanchorsAt: null,
  readAt: NOW,
  ...patch,
});

class MemoryState implements StructureAlertState {
  rows = new Map<number, string | null>();
  async all() {
    return new Map(this.rows);
  }
  async set(id: number, key: string | null) {
    this.rows.set(id, key);
  }
  async forget(ids: readonly number[]) {
    for (const id of ids) this.rows.delete(id);
  }
}

function setup() {
  const clock = new ManualClock(NOW);
  const state = new MemoryState();
  let structures: CorporationStructure[] = [];
  const raised: StructureNotice[] = [];
  const alerts = new StructureAlerts({
    structures: { all: async () => structures },
    state,
    clock,
    systemName: (id) => (id === 31001269 ? 'J164751' : null),
    notedOn: async (list) =>
      list.flatMap((s) =>
        s.structureId === 1
          ? [
              { structureId: 1, mapId: 'home' },
              { structureId: 1, mapId: 'ally' },
            ]
          : [],
      ),
    raise: async (n) => raised.push(n),
  });
  const fab = (status: StructureStatusDto, id = 1): CorporationStructure => ({
    structureId: id,
    name: 'J164751 - Whatever Fab',
    solarSystemId: 31001269,
    typeId: 35835,
    ownerCorporationId: 98742726,
    status,
  });
  return {
    alerts,
    state,
    clock,
    raised,
    set: (list: CorporationStructure[]) => (structures = list),
    fab,
  };
}

describe('structure alerts', () => {
  it('learns how things stand first, then tells each map a structure is noted on of new trouble once', async () => {
    const { alerts, raised, set, fab, clock } = setup();
    set([fab(fine({ fuelExpires: NOW + 3 * DAY })), fab(fine(), 2)]);
    expect(await alerts.check()).toBe(0); // already low on fuel at the first check: no news

    // Fuel keeps burning: under two days is worse news.
    clock.advance(DAY + HOUR);
    expect(await alerts.check()).toBe(2);
    expect(raised.map((n) => [n.mapId, n.title, n.severity])).toEqual([
      ['home', 'Whatever Fab: Fuel for under 2 days', 'danger'],
      ['ally', 'Whatever Fab: Fuel for under 2 days', 'danger'],
    ]);
    expect(raised[0]!.body).toMatch(/^J164751: fuel runs out /);
    // The parts, for Discord to word the place as the map names it.
    expect(raised[0]!.data).toEqual({
      solarSystemId: 31001269,
      structure: 'Whatever Fab',
      trouble: 'Fuel for under 2 days',
      detail: `Fuel runs out ${new Date(NOW + 3 * DAY).toISOString().slice(0, 16).replace('T', ' ')} ET`,
    });
    expect(await alerts.check()).toBe(0); // told once

    // Attacked: the armor timer, then the hull timer, each once.
    set([fab(fine({ state: 'armor_reinforce', stateTimerEnd: NOW + 2 * DAY }))]);
    expect(await alerts.check()).toBe(2);
    expect(raised.at(-1)).toMatchObject({ title: 'Whatever Fab: Reinforced', severity: 'danger' });
    expect(raised.at(-1)!.body).toMatch(/^J164751: Armor timer, ends /);
    set([fab(fine({ state: 'hull_reinforce' }))]);
    expect(await alerts.check()).toBe(2);
  });

  it('says nothing of fuel brought back, and tells again once trouble returns', async () => {
    expect(worthTelling(null, 'fuel-low')).toBe(true);
    expect(worthTelling('fuel-low', 'fuel-critical')).toBe(true);
    expect(worthTelling('fuel-critical', 'fuel-low')).toBe(false);
    expect(worthTelling('low-power', 'fuel-critical')).toBe(false);
    expect(worthTelling('fuel-low', 'reinforced:armor_reinforce')).toBe(true);
    expect(worthTelling('fuel-low', null)).toBe(false);

    const { alerts, raised, set, fab, state } = setup();
    set([fab(fine())]);
    await alerts.check();
    set([fab(fine({ fuelExpires: NOW + 5 * DAY }))]);
    await alerts.check();
    set([fab(fine())]);
    await alerts.check();
    set([fab(fine({ fuelExpires: NOW + 5 * DAY }))]);
    await alerts.check();
    expect(raised.filter((n) => n.mapId === 'home').map((n) => n.title)).toEqual([
      'Whatever Fab: Fuel for under a week',
      'Whatever Fab: Fuel for under a week',
    ]);
    // A structure no longer read is forgotten.
    set([]);
    await alerts.check();
    expect(state.rows.size).toBe(0);
  });
});
