import { beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '@darkbeacon/core';
import { describeEachDialect } from '@darkbeacon/db/testing';
import { EsiAnswerCache, tokenCharacter } from './esi-answer-cache.js';
import { EsiErrorLimit, EsiStructureReader } from './esi-structures.js';
import { EsiCorporationAlliances } from './external-adapters.js';
import {
  KyselyEsiResponseStore,
  type EsiResponseStore,
  type StoredEsiResponse,
} from './kysely-esi-responses.js';

const HOUR = 60 * 60_000;
const NOW = Date.UTC(2026, 11, 9, 12);

/** An EVE access token for a character (only its `sub` matters here). */
const tokenOf = (characterId: number) =>
  [
    Buffer.from('{}').toString('base64url'),
    Buffer.from(JSON.stringify({ sub: `CHARACTER:EVE:${characterId}` })).toString('base64url'),
    'sig',
  ].join('.');

class MemoryResponses implements EsiResponseStore {
  readonly rows = new Map<string, StoredEsiResponse>();
  async get(characterId: number, url: string) {
    return this.rows.get(`${characterId} ${url}`) ?? null;
  }
  async save(response: StoredEsiResponse) {
    this.rows.set(`${response.characterId} ${response.url}`, { ...response });
  }
  async prune(before: number) {
    let n = 0;
    for (const [key, row] of this.rows) if (row.expiresAt < before && this.rows.delete(key)) n++;
    return n;
  }
}

/** ESI answering one structure, cached an hour with an ETag, recording who asked and how. */
function fakeEsi(clock: ManualClock) {
  const asked: Array<{ who: string | null; etag: string | null }> = [];
  let name = 'Perimeter - Tower';
  const fetchFn = (async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    asked.push({ who: headers.get('authorization'), etag: headers.get('if-none-match') });
    const etag = `"${name}"`;
    const cache = {
      date: new Date(clock.now()).toUTCString(),
      expires: new Date(clock.now() + HOUR).toUTCString(),
      etag,
    };
    if (headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: cache });
    return Response.json({ name, solar_system_id: 30000144, owner_id: 98000001 }, { headers: cache });
  }) as typeof fetch;
  return {
    fetchFn,
    asked,
    rename(next: string) {
      name = next;
    },
  };
}

const reader = (clock: ManualClock, store: EsiResponseStore, fetchFn: typeof fetch) =>
  new EsiStructureReader({
    fetch: fetchFn,
    userAgent: 'test',
    baseUrl: 'https://esi.test',
    limit: new EsiErrorLimit({ clock }),
    responses: new EsiAnswerCache(store, clock),
  });

describe('kept ESI structure answers', () => {
  it("reads a token's character, and nothing from what is not a token", () => {
    expect(tokenCharacter(tokenOf(2112000001))).toBe(2112000001);
    expect(tokenCharacter('tok')).toBeNull();
  });

  it('serves an answer again only to the character it was read for, until Expires, also after a restart', async () => {
    const clock = new ManualClock(NOW);
    const store = new MemoryResponses();
    const esi = fakeEsi(clock);
    const first = reader(clock, store, esi.fetchFn);
    const read = async (r: EsiStructureReader, who: number) =>
      (await r.read([1035466617946], tokenOf(who))).found.map((s) => s.name);

    expect(await read(first, 1)).toEqual(['Perimeter - Tower']);
    expect(await read(first, 1)).toEqual(['Perimeter - Tower']);
    expect(esi.asked).toHaveLength(1);
    // Another character's login is its own question: its access may differ.
    expect(await read(first, 2)).toEqual(['Perimeter - Tower']);
    expect(esi.asked).toHaveLength(2);

    // A restart: the same answers, ESI not asked.
    clock.advance(HOUR / 2);
    expect(await read(reader(clock, store, esi.fetchFn), 1)).toEqual(['Perimeter - Tower']);
    expect(esi.asked).toHaveLength(2);
  });

  it('asks with the ETag once expired, and keeps the answer on a 304, takes the new one on a change', async () => {
    const clock = new ManualClock(NOW);
    const store = new MemoryResponses();
    const esi = fakeEsi(clock);
    const r = reader(clock, store, esi.fetchFn);
    const read = async () => (await r.read([1035466617946], tokenOf(1))).found.map((s) => s.name);
    await read();
    clock.advance(HOUR + 1);
    expect(await read()).toEqual(['Perimeter - Tower']);
    expect(esi.asked[1]).toMatchObject({ etag: '"Perimeter - Tower"' });
    // Fresh for another hour after the 304.
    expect(await read()).toEqual(['Perimeter - Tower']);
    expect(esi.asked).toHaveLength(2);
    esi.rename('Perimeter - Renamed');
    clock.advance(HOUR + 1);
    expect(await read()).toEqual(['Perimeter - Renamed']);
    expect(esi.asked).toHaveLength(3);
  });

  it('does not keep answers of a token that names no character', async () => {
    const clock = new ManualClock(NOW);
    const store = new MemoryResponses();
    const esi = fakeEsi(clock);
    const r = reader(clock, store, esi.fetchFn);
    await r.read([1035466617946], 'tok');
    await r.read([1035466617946], 'tok');
    expect(esi.asked).toHaveLength(2);
    expect(store.rows.size).toBe(0);
  });
});

describe('kept public ESI answers', () => {
  it("knows a corporation's alliance after a restart without asking ESI again", async () => {
    const clock = new ManualClock(NOW);
    const store = new MemoryResponses();
    let asked = 0;
    const fetchFn = (async () => {
      asked += 1;
      return Response.json(
        { name: 'Corp', alliance_id: 99000001 },
        {
          headers: {
            date: new Date(clock.now()).toUTCString(),
            expires: new Date(clock.now() + HOUR).toUTCString(),
          },
        },
      );
    }) as unknown as typeof fetch;
    const alliances = () =>
      new EsiCorporationAlliances({
        fetch: fetchFn,
        userAgent: 'test',
        clock,
        answers: new EsiAnswerCache(store, clock),
      });
    expect(await alliances().alliancesOf([98000001])).toEqual(new Map([[98000001, 99000001]]));
    expect(await alliances().alliancesOf([98000001])).toEqual(new Map([[98000001, 99000001]]));
    expect(asked).toBe(1);
  });
});

describeEachDialect('ESI response store', (ctx) => {
  let store: KyselyEsiResponseStore;
  beforeEach(() => {
    store = new KyselyEsiResponseStore(ctx.db);
  });

  it('keeps one answer per character and URL, replaces it and prunes the expired', async () => {
    const answer = {
      characterId: 2112000001,
      url: 'https://esi.test/universe/structures/1',
      body: '{}',
      etag: '"a"',
      expiresAt: NOW + HOUR,
      checkedAt: NOW,
    };
    await store.save(answer);
    await store.save({ ...answer, characterId: 0, expiresAt: NOW - HOUR });
    await store.save({ ...answer, body: '{"name":"x"}', etag: '"b"' });
    expect(await store.get(2112000001, answer.url)).toEqual({ ...answer, body: '{"name":"x"}', etag: '"b"' });
    expect(await store.get(2112000002, answer.url)).toBeNull();
    expect(await store.prune(NOW)).toBe(1);
    expect(await store.get(0, answer.url)).toBeNull();
  });
});
