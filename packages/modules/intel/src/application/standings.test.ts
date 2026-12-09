import { describe, expect, it, vi } from 'vitest';
import { ManualClock, type Actor } from '@darkbeacon/core';
import { standingTone } from '@darkbeacon/shared';
import { mergeStandings } from '../domain/standings.js';
import type {
  ContactPage,
  ContactsSource,
  SourceResult,
  StandingPilot,
  StandingPilots,
} from '../ports/index.js';
import { CONTACT_SCOPES, MemoryContactListStore, STANDINGS_TTL, Standings } from './standings.js';

const ALL = Object.values(CONTACT_SCOPES);
const alice: Actor = { kind: 'account', id: 'alice', instanceRole: 'user' };

describe('standings', () => {
  it('lets alliance contacts win over corporation and character ones, and the main over alts', () => {
    const merged = mergeStandings([
      {
        characterId: 1,
        corporationId: 98000001,
        allianceId: 99000001,
        character: [
          { id: 500, standing: -10 },
          { id: 600, standing: 5 },
        ],
        corporation: [{ id: 500, standing: -5 }],
        alliance: [{ id: 500, standing: 10 }],
      },
      {
        characterId: 2,
        corporationId: 98000002,
        allianceId: null,
        character: [
          { id: 600, standing: -10 },
          { id: 700, standing: -5 },
        ],
        corporation: null,
        alliance: null,
      },
    ]);
    expect(merged.get(500)).toBe(10);
    expect(merged.get(600)).toBe(5);
    expect(merged.get(700)).toBe(-5);
    // Own alliance and corporations are blue.
    expect(merged.get(99000001)).toBe(10);
    expect(merged.get(98000002)).toBe(10);
  });

  it("sorts standings into the game's five levels", () => {
    expect([10, 6, 5, 0.5, 0, -0.5, -5, -6, -10, null].map(standingTone)).toEqual([
      'excellent',
      'excellent',
      'good',
      'good',
      'neutral',
      'bad',
      'bad',
      'terrible',
      'terrible',
      'neutral',
    ]);
  });

  it('makes its own alliance and corporation +10 with no contacts at all (no scopes, no token)', async () => {
    let asked = 0;
    const standings = new Standings({
      pilots: {
        // Linked before contacts were asked for, and its token no longer works.
        characters: async () => [{ id: 1, corporationId: 98000001, allianceId: 1354830081, scopes: [] }],
        accessToken: async () => null,
      },
      contacts: {
        contacts: async () => {
          asked += 1;
          return { ok: true, data: [{ etag: null, contacts: [] }], nextAt: 0 };
        },
      },
      clock: new ManualClock(),
    });
    const result = await standings.forAccount(alice);
    const of = new Map(result.standings.map((s) => [s.id, s.standing]));
    expect(asked).toBe(0);
    expect(of.get(1354830081)).toBe(10);
    expect(of.get(98000001)).toBe(10);
    expect(standingTone(of.get(1354830081))).toBe('excellent');
    expect(result.missingScopes).toBe(true);
  });

  it('reads each list once with a character that has the scope, and says when scopes are missing', async () => {
    const calls: string[] = [];
    const pilots: StandingPilots = {
      characters: async () => [
        { id: 1, corporationId: 98000001, allianceId: 99000001, scopes: ALL },
        { id: 2, corporationId: 98000001, allianceId: 99000001, scopes: ALL },
        { id: 3, corporationId: 98000003, allianceId: null, scopes: ['esi-location.read_location.v1'] },
      ],
      accessToken: async (id) => `token-${id}`,
    };
    const contacts: ContactsSource = {
      contacts: async (owner, token) => {
        calls.push(`${owner.kind}:${owner.id}:${token}`);
        return {
          ok: true,
          data: [{ etag: null, contacts: [{ id: 4242, standing: owner.kind === 'alliance' ? -10 : 5 }] }],
          nextAt: 0,
        };
      },
    };
    const clock = new ManualClock();
    const standings = new Standings({ pilots, contacts, clock });
    const result = await standings.forAccount(alice);
    expect(calls.sort()).toEqual([
      'alliance:99000001:token-1',
      'character:1:token-1',
      'character:2:token-2',
      'corporation:98000001:token-1',
    ]);
    expect(result.missingScopes).toBe(true);
    expect(new Map(result.standings.map((s) => [s.id, s.standing])).get(4242)).toBe(-10);
    await standings.forAccount(alice);
    expect(calls).toHaveLength(4);
    await expect(standings.forAccount(null)).rejects.toThrow();
  });

  it('lets a standing set by hand win over contacts until it is cleared', async () => {
    const stored = new Map<number, number>();
    const standings = new Standings({
      pilots: {
        characters: async () => [{ id: 1, corporationId: 98000001, allianceId: null, scopes: ALL }],
        accessToken: async () => 'tok',
      },
      contacts: {
        contacts: async () => ({
          ok: true,
          data: [{ etag: null, contacts: [{ id: 99000666, standing: 5 }] }],
          nextAt: 0,
        }),
      },
      clock: new ManualClock(),
      overrides: {
        standingOverrides: async () => new Map(stored),
        setStandingOverride: async (_account, id, standing) => {
          if (standing === null) stored.delete(id);
          else stored.set(id, standing);
        },
      },
    });
    const of = (dto: { standings: Array<{ id: number; standing: number }> }) =>
      new Map(dto.standings.map((s) => [s.id, s.standing])).get(99000666);
    expect(of(await standings.forAccount(alice))).toBe(5);
    const set = await standings.set(alice, 99000666, -25);
    expect(of(set)).toBe(-10);
    expect(set.overrides).toEqual([99000666]);
    const cleared = await standings.set(alice, 99000666, null);
    expect(of(cleared)).toBe(5);
    expect(cleared.overrides).toEqual([]);
  });

  it('keeps the holders it could read when a token or a contact list fails, says so, and tries again soon', async () => {
    const errors: string[] = [];
    let esiDown = true;
    const pilots: StandingPilots = {
      // The main's token cannot be refreshed (SSO unreachable); the alt's works.
      characters: async () => [
        { id: 1, corporationId: 98000001, allianceId: 99000001, scopes: ALL },
        { id: 2, corporationId: 98000002, allianceId: 99000002, scopes: ALL },
      ],
      accessToken: async (id) => {
        if (id === 1 && esiDown) throw new TypeError('fetch failed');
        return `token-${id}`;
      },
    };
    const contacts: ContactsSource = {
      contacts: async (owner) =>
        owner.kind === 'alliance' && esiDown
          ? { ok: false, retryAt: 0, reason: 'HTTP 502' }
          : {
              ok: true,
              data: [
                { etag: null, contacts: [{ id: 99000666, standing: owner.kind === 'alliance' ? -10 : 0 }] },
              ],
              nextAt: 0,
            },
    };
    const clock = new ManualClock();
    const standings = new Standings({ pilots, contacts, clock, onError: (m) => errors.push(m) });
    const of = (dto: { standings: Array<{ id: number; standing: number }> }) =>
      new Map(dto.standings.map((s) => [s.id, s.standing]));

    // The read does not fail: own alliances stay +10, which tints an unmarked system in one's own
    // space dark blue.
    const first = of(await standings.forAccount(alice));
    expect(first.get(99000001)).toBe(10);
    expect(first.get(99000002)).toBe(10);
    expect(standingTone(first.get(99000666))).toBe('neutral');
    expect(errors.sort()).toEqual([
      'standings: alliance 99000002 contacts: HTTP 502',
      'standings: token of character 1: fetch failed',
    ]);

    // A partial read is not held for a quarter of an hour: a minute later ESI is asked again.
    esiDown = false;
    clock.advance(61_000);
    const second = of(await standings.forAccount(alice));
    expect(second.get(99000666)).toBe(-10);
    expect(standingTone(second.get(99000666))).toBe('terrible');
  });
});

const MINUTE = 60_000;
const bob: Actor = { kind: 'account', id: 'bob', instanceRole: 'user' };
const ofDto = (dto: { standings: Array<{ id: number; standing: number }> }) =>
  new Map(dto.standings.map((s) => [s.id, s.standing]));

/** A fake ESI: a list holds 4242 at the standing set for its owner (else nothing); every ask is recorded. */
function fakeEsi(clock: ManualClock, expiresIn = 5 * MINUTE) {
  const standing = new Map<string, number>();
  const asked: Array<{ owner: string; token: string; etags: Array<string | null> }> = [];
  let version = 1;
  let hold: Promise<void> | null = null;
  const source: ContactsSource = {
    contacts: async (owner, token, known): Promise<SourceResult<ContactPage[]>> => {
      asked.push({ owner: `${owner.kind}:${owner.id}`, token, etags: (known ?? []).map((p) => p.etag) });
      if (hold) await hold;
      const etag = `"${owner.kind}-${owner.id}-v${version}"`;
      const value = standing.get(`${owner.kind}:${owner.id}`);
      const page =
        known?.[0]?.etag === etag
          ? known[0]
          : { etag, contacts: value === undefined ? [] : [{ id: 4242, standing: value }] };
      return { ok: true, data: [page], nextAt: clock.now() + expiresIn };
    },
  };
  return {
    source,
    asked,
    standing,
    change(owner: string, value: number) {
      standing.set(owner, value);
      version += 1;
    },
    holdUntil(release: Promise<void>) {
      hold = release;
    },
    release() {
      hold = null;
    },
  };
}

function pilotsOf(byAccount: Map<string, StandingPilot[]>): StandingPilots {
  return {
    characters: async (accountId) => byAccount.get(accountId) ?? [],
    accessToken: async (id) => `token-${id}`,
    everyone: async () => [...byAccount.values()].flat().filter((c) => c.scopes.length > 0),
  };
}

describe('kept contact lists', () => {
  it('serves stored lists after a restart without asking ESI again', async () => {
    const clock = new ManualClock();
    const esi = fakeEsi(clock);
    esi.standing.set('alliance:99000001', -10);
    const store = new MemoryContactListStore();
    const pilots = pilotsOf(
      new Map([['alice', [{ id: 1, corporationId: 98000001, allianceId: 99000001, scopes: ALL }]]]),
    );
    const first = new Standings({ pilots, contacts: esi.source, clock, store });
    expect(ofDto(await first.forAccount(alice)).get(4242)).toBe(-10);
    expect(esi.asked).toHaveLength(3);

    // A new process (a deploy) on the same database.
    clock.advance(10 * MINUTE);
    const second = new Standings({ pilots, contacts: esi.source, clock, store });
    expect(ofDto(await second.forAccount(alice)).get(4242)).toBe(-10);
    expect(esi.asked).toHaveLength(3);
  });

  it('answers at once from a list past its time and reads it again behind the answer, with its ETag', async () => {
    const clock = new ManualClock();
    const esi = fakeEsi(clock);
    esi.standing.set('alliance:99000001', -10);
    const store = new MemoryContactListStore();
    const pilots = pilotsOf(
      new Map([['alice', [{ id: 1, corporationId: 98000001, allianceId: 99000001, scopes: ALL }]]]),
    );
    const standings = new Standings({ pilots, contacts: esi.source, clock, store });
    await standings.forAccount(alice);
    expect(esi.asked).toHaveLength(3);

    // Within the half hour nothing is asked.
    clock.advance(STANDINGS_TTL - MINUTE);
    await standings.forAccount(alice);
    expect(esi.asked).toHaveLength(3);

    // Past it, the old standings come back while ESI has not answered yet.
    clock.advance(2 * MINUTE);
    esi.change('alliance:99000001', 5);
    let release!: () => void;
    esi.holdUntil(new Promise<void>((resolve) => (release = resolve)));
    expect(ofDto(await standings.forAccount(alice)).get(4242)).toBe(-10);
    await vi.waitFor(() =>
      expect(
        esi.asked
          .slice(3)
          .map((a) => a.owner)
          .sort(),
      ).toEqual(['alliance:99000001', 'character:1', 'corporation:98000001']),
    );
    // Each list is asked with the ETag it was stored with.
    expect(esi.asked.find((a, i) => i >= 3 && a.owner === 'alliance:99000001')?.etags).toEqual([
      '"alliance-99000001-v1"',
    ]);
    // A second read meanwhile does not ask again.
    await standings.forAccount(alice);
    expect(esi.asked).toHaveLength(6);
    esi.release();
    release();
    await vi.waitFor(async () => expect(ofDto(await standings.forAccount(alice)).get(4242)).toBe(5));
    expect(esi.asked).toHaveLength(6);
  });

  it("never asks before ESI's Expires, even past its own time", async () => {
    const clock = new ManualClock();
    const esi = fakeEsi(clock, 2 * 60 * MINUTE);
    const pilots = pilotsOf(
      new Map([['alice', [{ id: 1, corporationId: 98000001, allianceId: null, scopes: ALL }]]]),
    );
    const standings = new Standings({ pilots, contacts: esi.source, clock });
    await standings.forAccount(alice);
    expect(esi.asked).toHaveLength(2);
    clock.advance(STANDINGS_TTL + MINUTE);
    await standings.forAccount(alice);
    expect(esi.asked).toHaveLength(2);
    clock.advance(2 * 60 * MINUTE);
    await standings.forAccount(alice);
    await vi.waitFor(() => expect(esi.asked).toHaveLength(4));
  });

  it('keeps serving a stored list while ESI fails, and tries again a minute later', async () => {
    const clock = new ManualClock();
    const errors: string[] = [];
    let down = false;
    let asked = 0;
    const contacts: ContactsSource = {
      contacts: async () => {
        asked += 1;
        return down
          ? { ok: false, retryAt: 0, reason: 'HTTP 502' }
          : { ok: true, data: [{ etag: '"a"', contacts: [{ id: 4242, standing: -10 }] }], nextAt: 0 };
      },
    };
    const pilots = pilotsOf(
      new Map([
        ['alice', [{ id: 1, corporationId: 98000001, allianceId: null, scopes: [CONTACT_SCOPES.character] }]],
      ]),
    );
    const standings = new Standings({ pilots, contacts, clock, onError: (m) => errors.push(m) });
    await standings.forAccount(alice);
    down = true;
    clock.advance(STANDINGS_TTL);
    expect(ofDto(await standings.forAccount(alice)).get(4242)).toBe(-10);
    await vi.waitFor(() => expect(errors).toEqual(['standings: character 1 contacts: HTTP 502']));
    clock.advance(30_000);
    expect(ofDto(await standings.forAccount(alice)).get(4242)).toBe(-10);
    expect(asked).toBe(2);
    clock.advance(31_000);
    await standings.forAccount(alice);
    await vi.waitFor(() => expect(asked).toBe(3));
  });
});

describe('who sees kept contact lists', () => {
  it('serves a corporation or alliance list only to an account with a member in it now, holding the scope', async () => {
    const clock = new ManualClock();
    const esi = fakeEsi(clock);
    esi.standing.set('corporation:98000001', -10);
    esi.standing.set('alliance:99000001', -10);
    const store = new MemoryContactListStore();
    const accounts = new Map<string, StandingPilot[]>([
      ['alice', [{ id: 1, corporationId: 98000001, allianceId: 99000001, scopes: ALL }]],
      ['bob', [{ id: 2, corporationId: 98000002, allianceId: null, scopes: ALL }]],
    ]);
    const standings = new Standings({ pilots: pilotsOf(accounts), contacts: esi.source, clock, store });
    expect(ofDto(await standings.forAccount(alice)).get(4242)).toBe(-10);
    expect(store.stored.has('corporation:98000001')).toBe(true);

    // Bob has nobody in that corporation: neither its list nor alice's own reach him.
    expect(ofDto(await standings.forAccount(bob)).get(4242)).toBeUndefined();

    // In the corporation, but his token lacks the corporation's and alliance's scopes.
    accounts.set('bob', [
      { id: 2, corporationId: 98000001, allianceId: 99000001, scopes: [CONTACT_SCOPES.character] },
    ]);
    expect(ofDto(await standings.forAccount(bob)).get(4242)).toBeUndefined();

    // With them, he is served the stored list without ESI being asked for it again.
    accounts.set('bob', [{ id: 2, corporationId: 98000001, allianceId: 99000001, scopes: ALL }]);
    const before = esi.asked.length;
    expect(ofDto(await standings.forAccount(bob)).get(4242)).toBe(-10);
    expect(esi.asked.slice(before)).toEqual([]);
  });

  it("stops serving a corporation's list once the character has left it", async () => {
    const clock = new ManualClock();
    const esi = fakeEsi(clock);
    esi.standing.set('corporation:98000001', -10);
    const accounts = new Map<string, StandingPilot[]>([
      ['alice', [{ id: 1, corporationId: 98000001, allianceId: null, scopes: ALL }]],
    ]);
    const standings = new Standings({ pilots: pilotsOf(accounts), contacts: esi.source, clock });
    expect(ofDto(await standings.forAccount(alice)).get(4242)).toBe(-10);
    // Affiliation now says another corporation, whose contacts do not list 4242.
    accounts.set('alice', [{ id: 1, corporationId: 98000009, allianceId: null, scopes: ALL }]);
    expect(ofDto(await standings.forAccount(alice)).get(4242)).toBeUndefined();
  });

  it('stops serving a revoked or unlinked character and prunes what nobody may read', async () => {
    const clock = new ManualClock();
    const esi = fakeEsi(clock);
    esi.standing.set('character:1', -10);
    const store = new MemoryContactListStore();
    const accounts = new Map<string, StandingPilot[]>([
      [
        'alice',
        [
          { id: 1, corporationId: 98000001, allianceId: 99000001, scopes: ALL },
          { id: 3, corporationId: 98000001, allianceId: 99000001, scopes: ALL },
        ],
      ],
    ]);
    const standings = new Standings({ pilots: pilotsOf(accounts), contacts: esi.source, clock, store });
    expect(ofDto(await standings.forAccount(alice)).get(4242)).toBe(-10);
    expect([...store.stored.keys()].sort()).toEqual([
      'alliance:99000001',
      'character:1',
      'character:3',
      'corporation:98000001',
    ]);

    // Character 1's token is revoked: it has no scopes, and its own list is no longer served.
    accounts.set('alice', [
      { id: 1, corporationId: 98000001, allianceId: 99000001, scopes: [] },
      { id: 3, corporationId: 98000001, allianceId: 99000001, scopes: ALL },
    ]);
    expect(ofDto(await standings.forAccount(alice)).get(4242)).toBeUndefined();
    expect(await standings.prune()).toBe(1);
    expect([...store.stored.keys()].sort()).toEqual([
      'alliance:99000001',
      'character:3',
      'corporation:98000001',
    ]);

    // Character 3 is unlinked too: nobody may read any list any more.
    accounts.set('alice', []);
    expect(await standings.prune()).toBe(3);
    expect(store.stored.size).toBe(0);
  });
});
