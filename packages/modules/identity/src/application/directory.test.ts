import { describe, expect, it } from 'vitest';
import { ManualClock } from '@darkbeacon/core';
import type { EveDirectory, EveNameStore, StoredEveName } from '../ports/eve-directory.js';
import { EveDirectoryService } from './directory.js';

const DAY = 24 * 60 * 60 * 1000;

/** ESI that knows one corporation and one character, and counts what it is asked. */
function fakeEsi() {
  const asked: string[] = [];
  const directory: EveDirectory = {
    search: async () => [],
    idsByName: async () => [],
    names: async (ids) => {
      asked.push(`names:${[...ids].join(',')}`);
      return [
        { id: 98000001, name: 'Corp One', category: 'corporation' as const },
        { id: 2112000001, name: 'Pilot', category: 'character' as const },
      ].filter((n) => ids.includes(n.id));
    },
    ticker: async (_category, id) => {
      asked.push(`ticker:${id}`);
      return 'CO1';
    },
  };
  return { directory, asked };
}

class MemoryNames implements EveNameStore {
  readonly rows = new Map<number, StoredEveName>();
  async names(ids: readonly number[]) {
    return new Map(ids.flatMap((id) => (this.rows.has(id) ? [[id, this.rows.get(id)!] as const] : [])));
  }
  async saveNames(names: readonly StoredEveName[]) {
    for (const n of names) this.rows.set(n.id, { ...n });
  }
}

const service = (directory: EveDirectory, store: EveNameStore, clock: ManualClock) =>
  new EveDirectoryService({ directory, store, clock, characters: {} as never, accounts: {} as never });

describe('names and tickers kept between restarts', () => {
  it('serves names and tickers from the store after a restart without asking ESI', async () => {
    const clock = new ManualClock();
    const store = new MemoryNames();
    const esi = fakeEsi();
    const expected = [
      { id: 98000001, name: 'Corp One', category: 'corporation', ticker: 'CO1' },
      { id: 2112000001, name: 'Pilot', category: 'character', ticker: null },
    ];
    expect(await service(esi.directory, store, clock).entities([98000001, 2112000001])).toEqual(expected);
    expect(esi.asked).toEqual(['names:98000001,2112000001', 'ticker:98000001']);

    // A new process on the same database.
    clock.advance(2 * DAY);
    expect(await service(esi.directory, store, clock).entities([98000001, 2112000001])).toEqual(expected);
    expect(esi.asked).toHaveLength(2);
  });

  it('asks again for a name stored more than a week ago, keeping its ticker when the name is the same', async () => {
    const clock = new ManualClock();
    const store = new MemoryNames();
    const esi = fakeEsi();
    await service(esi.directory, store, clock).entities([98000001]);
    clock.advance(8 * DAY);
    expect(await service(esi.directory, store, clock).entities([98000001])).toEqual([
      { id: 98000001, name: 'Corp One', category: 'corporation', ticker: 'CO1' },
    ]);
    expect(esi.asked).toEqual(['names:98000001', 'ticker:98000001', 'names:98000001']);
  });

  it('leaves other categories of the shared book out', async () => {
    const clock = new ManualClock();
    const store = new MemoryNames();
    await store.saveNames([
      { id: 500001, name: 'Caldari State', category: 'faction', ticker: null, updatedAt: clock.now() },
    ]);
    const esi = fakeEsi();
    expect(await service(esi.directory, store, clock).entities([500001])).toEqual([]);
  });
});
