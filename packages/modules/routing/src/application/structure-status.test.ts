import { describe, expect, it } from 'vitest';
import { ManualClock } from '@darkbeacon/core';
import {
  FUEL_CRITICAL_MS,
  FUEL_LOW_MS,
  FUEL_RESERVE_MS,
  FUEL_WATCH_MS,
  structureTrouble,
  type StructureStatusDto,
} from '@darkbeacon/shared';
import { EsiStructuresError } from '../domain/bridges.js';
import {
  fuelHistory,
  FUEL_HISTORY_MS,
  CORPORATION_STRUCTURES_READ_SCOPE,
  STRUCTURE_STATUS_EVERY_MS,
  StructureStatusBook,
  type CorporationStructure,
  type CorporationStructureReader,
  type CorporationStructureRepository,
} from './structure-status.js';

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60_000;

const status = (patch: Partial<StructureStatusDto> = {}): StructureStatusDto => ({
  fuelExpires: NOW + 30 * 24 * HOUR,
  state: 'shield_vulnerable',
  stateTimerStart: null,
  stateTimerEnd: null,
  reinforceHour: 18,
  services: [{ name: 'Manufacturing (Standard)', online: true }],
  unanchorsAt: null,
  readAt: NOW,
  ...patch,
});

const structure = (id: number, corporationId: number, solarSystemId = 30000142): CorporationStructure => ({
  structureId: id,
  name: `Jita - ${id}`,
  solarSystemId,
  typeId: 35832,
  ownerCorporationId: corporationId,
  status: status(),
});

class MemoryRepo implements CorporationStructureRepository {
  rows = new Map<number, CorporationStructure[]>();
  reads = new Map<number, number>();
  async replace(corporationId: number, structures: readonly CorporationStructure[], readAt: number) {
    this.rows.set(corporationId, [...structures]);
    this.reads.set(corporationId, readAt);
  }
  async readTimes(ids: readonly number[]) {
    return new Map(ids.flatMap((id) => (this.reads.has(id) ? [[id, this.reads.get(id)!] as const] : [])));
  }
  async all() {
    return [...this.rows.values()].flat();
  }
  async inSystems(systems: readonly number[]) {
    return [...this.rows.values()].flat().filter((s) => systems.includes(s.solarSystemId));
  }
  async ofCorporations(ids: readonly number[], systems?: readonly number[]) {
    return ids
      .flatMap((id) => this.rows.get(id) ?? [])
      .filter((s) => !systems || systems.includes(s.solarSystemId));
  }
}

/** Characters 1 and 2 in corporation 98000100 (1 lacks the role), 3 in corporation 98000200; 4 in none. */
function setup(
  answers: Record<number, () => Promise<{ corporationId: number; structures: CorporationStructure[] }>>,
  corporations: Record<number, number> = { 1: 98000100, 2: 98000100, 3: 98000200 },
) {
  const clock = new ManualClock(NOW);
  const repo = new MemoryRepo();
  const asked: number[] = [];
  const reader: CorporationStructureReader = {
    structures: (id) => {
      asked.push(id);
      return answers[id]!();
    },
  };
  const book = new StructureStatusBook({
    reader,
    repo,
    clock,
    characters: {
      withScopes: async (scopes) => (scopes.includes(CORPORATION_STRUCTURES_READ_SCOPE) ? [1, 2, 3] : []),
    },
    pilots: {
      affiliation: async (id) =>
        corporations[id] ? { corporationId: corporations[id]!, allianceId: null } : null,
      charactersOf: async (account) =>
        account === 'mine'
          ? [{ id: 2, name: 'Two' }]
          : account === 'both'
            ? [
                { id: 2, name: 'Two' },
                { id: 3, name: 'Three' },
              ]
            : [{ id: 4, name: 'Four' }],
    },
  });
  return { book, repo, clock, asked };
}

describe('the structure status of my corporations', () => {
  it('reads each corporation with the first character that has the role, about hourly', async () => {
    const { book, repo, clock, asked } = setup({
      1: async () => {
        throw new EsiStructuresError('forbidden', 'no role');
      },
      2: async () => ({
        corporationId: 98000100,
        structures: [structure(11, 98000100), structure(12, 98000100, 30000144)],
      }),
      3: async () => ({ corporationId: 98000200, structures: [structure(21, 98000200)] }),
    });
    expect(await book.refresh()).toEqual({ read: 2, structures: 3, refused: 0, failed: 0 });
    expect(asked).toEqual([1, 2, 3]);
    expect(repo.rows.get(98000100)?.map((s) => s.structureId)).toEqual([11, 12]);

    // Not due yet: nothing is asked.
    clock.advance(STRUCTURE_STATUS_EVERY_MS - 1);
    expect(await book.refresh()).toEqual({ read: 0, structures: 0, refused: 0, failed: 0 });
    expect(asked).toHaveLength(3);
    clock.advance(1);
    await book.refresh();
    expect(asked).toHaveLength(6);
  });

  it('counts a corporation nobody may read as refused, and one EVE does not answer for as failed', async () => {
    const { book, repo, clock, asked } = setup({
      1: async () => {
        throw new EsiStructuresError('no-token', 'none');
      },
      2: async () => {
        throw new EsiStructuresError('forbidden', 'no role');
      },
      3: async () => {
        throw new EsiStructuresError('unavailable', 'down');
      },
    });
    expect(await book.refresh()).toEqual({ read: 0, structures: 0, refused: 1, failed: 1 });
    expect(repo.reads.size).toBe(0);
    // EVE's silence is tried again at the next check; a refusal only about hourly (403s cost).
    clock.advance(5 * 60_000);
    expect(await book.refresh()).toEqual({ read: 0, structures: 0, refused: 0, failed: 1 });
    expect(asked).toEqual([1, 2, 3, 3]);
    clock.advance(STRUCTURE_STATUS_EVERY_MS);
    await book.refresh();
    expect(asked).toEqual([1, 2, 3, 3, 1, 2, 3]);
  });

  it('never asks about an NPC corporation (no structures there; ESI answers 403)', async () => {
    const { book, asked } = setup(
      {
        1: async () => ({ corporationId: 98000100, structures: [] }),
        2: async () => ({ corporationId: 1000169, structures: [] }),
        3: async () => ({ corporationId: 1000172, structures: [] }),
      },
      { 1: 98000100, 2: 1000169, 3: 1000172 },
    );
    expect(await book.refresh()).toEqual({ read: 1, structures: 0, refused: 0, failed: 0 });
    expect(asked).toEqual([1]);
  });

  it('shows an account only the structures of its own characters’ corporations', async () => {
    const { book } = setup({
      1: async () => ({
        corporationId: 98000100,
        structures: [structure(11, 98000100), structure(12, 98000100, 30000144)],
      }),
      2: async () => ({ corporationId: 98000100, structures: [] }),
      3: async () => ({ corporationId: 98000200, structures: [structure(21, 98000200)] }),
    });
    await book.refresh();
    expect((await book.forAccount('mine')).map((s) => s.structureId)).toEqual([11, 12]);
    expect((await book.forAccount('mine', [30000144])).map((s) => s.structureId)).toEqual([12]);
    expect((await book.forAccount('both')).map((s) => s.structureId).sort()).toEqual([11, 12, 21]);
    expect(await book.forAccount('stranger')).toEqual([]);
  });
});

describe('what is wrong with a structure', () => {
  it('puts a running timer first, then unanchoring and fuel', () => {
    expect(structureTrouble(status(), NOW)).toBeNull();
    expect(structureTrouble(status({ state: 'armor_reinforce' }), NOW)).toBe('reinforced');
    expect(structureTrouble(status({ state: 'hull_reinforce', fuelExpires: null }), NOW)).toBe('reinforced');
    expect(structureTrouble(status({ state: 'hull_vulnerable' }), NOW)).toBe('vulnerable');
    expect(structureTrouble(status({ unanchorsAt: NOW + HOUR }), NOW)).toBe('unanchoring');
    expect(structureTrouble(status({ fuelExpires: null }), NOW)).toBe('low-power');
    expect(structureTrouble(status({ fuelExpires: NOW - 1 }), NOW)).toBe('low-power');
    expect(structureTrouble(status({ fuelExpires: NOW + FUEL_CRITICAL_MS - 1 }), NOW)).toBe('fuel-critical');
    expect(structureTrouble(status({ fuelExpires: NOW + FUEL_LOW_MS - 1 }), NOW)).toBe('fuel-low');
    expect(structureTrouble(status({ fuelExpires: NOW + FUEL_RESERVE_MS - 1 }), NOW)).toBe('fuel-reserve');
    expect(structureTrouble(status({ fuelExpires: NOW + FUEL_WATCH_MS - 1 }), NOW)).toBe('fuel-watch');
    expect(structureTrouble(status({ fuelExpires: NOW + FUEL_WATCH_MS }), NOW)).toBeNull();
  });
});

describe("a structure's fuel history", () => {
  it('starts with the last read, adds a read whose fuel end moved, and keeps 90 days', () => {
    const first = fuelHistory(undefined, status({ fuelExpires: NOW + 10 * 24 * HOUR }), NOW);
    expect(first).toEqual([{ at: NOW, fuelExpires: NOW + 10 * 24 * HOUR }]);
    const before = status({ fuelExpires: NOW + 10 * 24 * HOUR, fuelHistory: first });
    // Burning: the end does not move, nothing new.
    expect(fuelHistory(before, status({ fuelExpires: NOW + 10 * 24 * HOUR + 60_000 }), NOW + HOUR)).toEqual(
      first,
    );
    // Refuelled.
    const refuel = fuelHistory(before, status({ fuelExpires: NOW + 40 * 24 * HOUR }), NOW + 2 * HOUR);
    expect(refuel).toEqual([...first, { at: NOW + 2 * HOUR, fuelExpires: NOW + 40 * 24 * HOUR }]);
    // Old entries go, but the last one before the window stays to draw from.
    const later = NOW + 2 * HOUR + FUEL_HISTORY_MS + HOUR;
    expect(
      fuelHistory(status({ fuelHistory: refuel }), status({ fuelExpires: null }), later).map((h) => h.at),
    ).toEqual([NOW + 2 * HOUR, later]);
    // A status kept before the history: its read stands in.
    expect(
      fuelHistory(status({ readAt: NOW - HOUR }), status({ fuelExpires: NOW + 60 * 24 * HOUR }), NOW),
    ).toEqual([
      { at: NOW - HOUR, fuelExpires: NOW + 30 * 24 * HOUR },
      { at: NOW, fuelExpires: NOW + 60 * 24 * HOUR },
    ]);
  });
});
