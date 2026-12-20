import { describe, expect, it } from 'vitest';
import { ManualClock } from '@darkbeacon/core';
import type { StructureStatusDto } from '@darkbeacon/shared';
import {
  StructureAlerts,
  fuelChange,
  worthTelling,
  type StructureAlertState,
  type StructureNotice,
  type ToldState,
} from './structure-alerts.js';
import type { CorporationStructure } from './structure-status.js';

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const fine = (patch: Partial<StructureStatusDto> = {}): StructureStatusDto => ({
  fuelExpires: NOW + 60 * DAY,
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
  rows = new Map<number, ToldState>();
  async all() {
    return new Map(this.rows);
  }
  async set(id: number, state: ToldState) {
    this.rows.set(id, state);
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
  const places = new Map<number, string>();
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
          : s.structureId === 2
            ? [{ structureId: 2, mapId: 'home' }]
            : [],
      ),
    raise: async (n) => raised.push(n),
    placeNames: async (_mapId, ids) =>
      new Map(ids.flatMap((id) => (places.has(id) ? [[id, places.get(id)!]] : []))),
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
    places,
    set: (list: CorporationStructure[]) => (structures = list),
    fab,
  };
}

/** What a notice says of its (first) structure: "Whatever Fab: Refuelled". */
const said = (n: StructureNotice) => `${n.data.structure}: ${n.data.trouble}`;

describe('structure alerts', () => {
  it('learns how things stand first, then tells each map a structure is noted on of new trouble once', async () => {
    const { alerts, raised, set, fab, clock } = setup();
    set([fab(fine({ fuelExpires: NOW + 3 * DAY })), fab(fine(), 2)]);
    expect(await alerts.check()).toBe(0); // already low on fuel at the first check: no news

    // Fuel keeps burning: under a day is worse news.
    clock.advance(2 * DAY + HOUR);
    expect(await alerts.check()).toBe(2);
    expect(raised.map((n) => [n.mapId, said(n), n.severity])).toEqual([
      ['home', 'Whatever Fab: Fuel for under a day', 'danger'],
      ['ally', 'Whatever Fab: Fuel for under a day', 'danger'],
    ]);
    expect(raised[0]!.body).toBe('Whatever Fab: fuel for 23 h');
    // The parts, for Discord to word the place as the map names it.
    const part = {
      solarSystemId: 31001269,
      structure: 'Whatever Fab',
      trouble: 'Fuel for under a day',
      detail: 'Fuel for 23 h',
      typeId: 35835,
      perHour: null,
      at: NOW + 3 * DAY,
      lead: 'Fuel runs out',
      was: null,
      severity: 'danger',
    };
    expect(raised[0]!.data).toEqual({ ...part, structures: [part] });
    expect(await alerts.check()).toBe(0); // told once

    // Attacked: the armor timer, then the hull timer, each once.
    set([fab(fine({ state: 'armor_reinforce', stateTimerEnd: NOW + 2 * DAY }))]);
    expect(await alerts.check()).toBe(2);
    expect([said(raised.at(-1)!), raised.at(-1)!.severity]).toEqual(['Whatever Fab: Reinforced', 'danger']);
    expect(raised.at(-1)!.body).toMatch(/^Whatever Fab: Armor timer, ends /);
    set([fab(fine({ state: 'hull_reinforce' }))]);
    expect(await alerts.check()).toBe(2);
  });

  it('tells every structure that changed in one notice a map, a section each, the loudest severity', async () => {
    const { alerts, raised, set, fab, clock, places } = setup();
    const bay = (status: StructureStatusDto): CorporationStructure => ({
      ...fab(status, 2),
      name: 'J164751 - Whatever Bay',
      typeId: 35832,
    });
    set([fab(fine({ fuelExpires: NOW + 40 * DAY })), bay(fine({ fuelExpires: NOW + 10 * DAY }))]);
    await alerts.check();
    clock.advance(HOUR);
    set([
      fab(
        fine({
          fuelExpires: NOW + 50 * DAY,
          services: [
            { name: 'Moon Drilling', online: true },
            { name: 'Reprocessing', online: true },
          ],
        }),
      ),
      bay(fine({ fuelExpires: NOW + 10 * DAY })),
    ]);
    expect(await alerts.check()).toBe(2); // one notice for each of the two maps
    const home = raised.find((n) => n.mapId === 'home')!;
    expect(said(home)).toBe('Whatever Fab: Refuelled'); // only what changed
    expect(home.title).toBe('Structures in J164751'); // where they are
    expect(home.data.structures.map((p) => p.perHour)).toEqual([12]);

    // Both change at once: one notice, a section each.
    raised.length = 0;
    clock.advance(HOUR);
    set([fab(fine({ fuelExpires: NOW + 60 * DAY })), bay(fine({ fuelExpires: NOW + 70 * DAY }))]);
    expect(await alerts.check()).toBe(2);
    const both = raised.find((n) => n.mapId === 'home')!;
    expect(both).toMatchObject({ title: 'Structures in J164751', severity: 'info' });

    // Where, as the map names it (home's own name), the same as everywhere in the app.
    raised.length = 0;
    places.set(31001269, 'Whatever Bay (Home)');
    clock.advance(HOUR);
    set([fab(fine({ fuelExpires: NOW + 80 * DAY })), bay(fine({ fuelExpires: NOW + 70 * DAY }))]);
    await alerts.check();
    expect(raised.map((n) => n.title)).toEqual([
      'Structures in Whatever Bay (Home)',
      'Structures in Whatever Bay (Home)',
    ]);
    expect(both.data.structures.map((p) => p.structure)).toEqual(['Whatever Fab', 'Whatever Bay']);
    expect(both.body.split('\n')).toHaveLength(2);
  });

  it('tells each fuel level once as it burns down: 30 days, the 14-day reserve, 7 days, a day', async () => {
    const { alerts, raised, set, fab, clock } = setup();
    set([fab(fine({ fuelExpires: NOW + 31 * DAY }))]);
    await alerts.check();
    const seen: Array<[string, string]> = [];
    for (let check = 0; check < 62; check++) {
      clock.advance(DAY / 2);
      await alerts.check();
    }
    for (const n of raised.filter((r) => r.mapId === 'home')) seen.push([said(n), n.severity]);
    expect(seen).toEqual([
      ['Whatever Fab: Fuel for under 30 days', 'info'],
      ['Whatever Fab: Fuel reserve: under 14 days', 'warning'],
      ['Whatever Fab: Fuel for under 7 days', 'danger'],
      ['Whatever Fab: Fuel for under a day', 'danger'],
      ['Whatever Fab: Out of fuel: low power', 'danger'],
    ]);
  });

  it('tells fuel added with how long it lasts now, and fuel taken, but not ESI rounding', async () => {
    expect(fuelChange(null, NOW)).toBeNull();
    expect(fuelChange(NOW, NOW + 30 * 60_000)).toBeNull();
    expect(fuelChange(NOW, NOW + DAY)).toBe('refuelled');
    expect(fuelChange(NOW, NOW - DAY)).toBe('fuel-shorter');

    const { alerts, raised, set, fab } = setup();
    set([fab(fine({ fuelExpires: NOW + 40 * DAY }))]);
    await alerts.check();
    set([fab(fine({ fuelExpires: NOW + 40 * DAY + 10 * 60_000 }))]);
    expect(await alerts.check()).toBe(0);
    set([fab(fine({ fuelExpires: NOW + 50 * DAY + 6 * HOUR }))]);
    expect(await alerts.check()).toBe(2);
    expect([said(raised[0]!), raised[0]!.severity]).toEqual(['Whatever Fab: Refuelled', 'info']);
    expect(raised[0]!.body).toBe('Whatever Fab: fuel for 50 days 6 h (was 40 days 0 h)');
    expect(raised[0]!.data).toMatchObject({
      at: NOW + 50 * DAY + 6 * HOUR,
      was: NOW + 40 * DAY + 10 * 60_000,
    });
    set([fab(fine({ fuelExpires: NOW + 45 * DAY }))]);
    expect(await alerts.check()).toBe(2);
    expect([said(raised.at(-1)!), raised.at(-1)!.severity]).toEqual([
      'Whatever Fab: Fuel runs out sooner',
      'warning',
    ]);
  });

  it('tells a refuel, not "under 30 days", when fuel is first kept or known again', async () => {
    const { alerts, raised, set, fab, state } = setup();
    // As left by the release before fuel was kept: told fine, fuel unknown.
    state.rows.set(1, { key: null, fuelExpires: null });
    set([fab(fine({ fuelExpires: NOW + 24 * DAY }))]);
    expect(await alerts.check()).toBe(2);
    expect([said(raised[0]!), raised[0]!.severity]).toEqual(['Whatever Fab: Refuelled', 'info']);
    expect(raised[0]!.body).toBe('Whatever Fab: fuel for 24 days 0 h');
    expect(raised[0]!.data).toMatchObject({ at: NOW + 24 * DAY, was: null });
    expect(await alerts.check()).toBe(0);
  });

  it('tells fuel brought back as a refuel, and tells again once trouble returns', async () => {
    expect(worthTelling(null, 'fuel-watch')).toBe(true);
    expect(worthTelling('fuel-watch', 'fuel-reserve')).toBe(true);
    expect(worthTelling('fuel-low', 'fuel-critical')).toBe(true);
    expect(worthTelling('fuel-critical', 'fuel-low')).toBe(false);
    expect(worthTelling('low-power', 'fuel-critical')).toBe(false);
    expect(worthTelling('fuel-low', 'reinforced:armor_reinforce')).toBe(true);
    expect(worthTelling('fuel-low', null)).toBe(false);

    const { alerts, raised, set, fab, state } = setup();
    set([fab(fine())]);
    await alerts.check();
    set([fab(fine({ fuelExpires: NOW + 20 * DAY }))]);
    await alerts.check();
    set([fab(fine())]);
    await alerts.check();
    set([fab(fine({ fuelExpires: NOW + 20 * DAY }))]);
    await alerts.check();
    expect(raised.filter((n) => n.mapId === 'home').map(said)).toEqual([
      'Whatever Fab: Fuel for under 30 days',
      'Whatever Fab: Refuelled',
      'Whatever Fab: Fuel for under 30 days',
    ]);
    // A structure no longer read is forgotten.
    set([]);
    await alerts.check();
    expect(state.rows.size).toBe(0);
  });
});
