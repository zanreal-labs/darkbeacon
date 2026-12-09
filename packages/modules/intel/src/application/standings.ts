import { requireAccount, type Actor, type Clock } from '@darkbeacon/core';
import type { StandingsDto } from '@darkbeacon/shared';
import { MINUTE } from '../domain/activity.js';
import { mergeStandings, type CharacterContacts, type Contact } from '../domain/standings.js';
import type {
  ContactListStore,
  ContactOwner,
  ContactsSource,
  ContactOwnerKind,
  IntelRepository,
  StandingPilot,
  StandingPilots,
  StoredContactList,
} from '../ports/index.js';

export const CONTACT_SCOPES = {
  character: 'esi-characters.read_contacts.v1',
  corporation: 'esi-corporations.read_contacts.v1',
  alliance: 'esi-alliances.read_contacts.v1',
} as const;

/**
 * How long a contact list is served before ESI is asked again. ESI caches contacts for five
 * minutes, but standings are set by hand by a corporation's or alliance's diplomats and change a
 * few times a week; one standing that matters now can be set by hand on the map at once. Half an
 * hour keeps a whole corporation's reads to two per hour. A list is never asked for before ESI's
 * own `Expires`, whatever this says.
 */
export const STANDINGS_TTL = 30 * MINUTE;
/** A list that could not be read (ESI or the token refresh failed) is asked for again a minute later. */
const RETRY = MINUTE;

const KINDS = ['character', 'corporation', 'alliance'] as const satisfies readonly ContactOwnerKind[];

/** A list an account may read, and its characters that may read it (main first). */
interface Readable extends ContactOwner {
  readers: number[];
}

const keyOf = (owner: ContactOwner) => `${owner.kind}:${owner.id}`;

function ownerId(pilot: StandingPilot, kind: ContactOwnerKind): number | null {
  return kind === 'character' ? pilot.id : kind === 'corporation' ? pilot.corporationId : pilot.allianceId;
}

/**
 * The contact lists these characters may read, as ESI allows it: a character's own with the
 * character scope, its current corporation's and alliance's with theirs. Membership is the
 * affiliation identity keeps current; a token that stopped working has no scopes.
 */
export function readableLists(pilots: readonly StandingPilot[]): Map<string, Readable> {
  const result = new Map<string, Readable>();
  for (const pilot of pilots) {
    for (const kind of KINDS) {
      const id = ownerId(pilot, kind);
      if (id === null || !pilot.scopes.includes(CONTACT_SCOPES[kind])) continue;
      const key = keyOf({ kind, id });
      const known = result.get(key);
      if (known) known.readers.push(pilot.id);
      else result.set(key, { kind, id, readers: [pilot.id] });
    }
  }
  return result;
}

/** Contact lists in memory: for tests, and for an instance built without a database. */
export class MemoryContactListStore implements ContactListStore {
  readonly stored = new Map<string, StoredContactList>();

  async lists(owners: readonly ContactOwner[]): Promise<StoredContactList[]> {
    return owners.flatMap((o) => this.stored.get(keyOf(o)) ?? []);
  }

  async save(list: StoredContactList): Promise<void> {
    this.stored.set(keyOf(list), structuredClone(list));
  }

  async owners(): Promise<ContactOwner[]> {
    return [...this.stored.values()].map(({ kind, id }) => ({ kind, id }));
  }

  async remove(owners: readonly ContactOwner[]): Promise<void> {
    for (const o of owners) this.stored.delete(keyOf(o));
  }
}

/**
 * The signed-in account's standings, from the contacts of its characters, their corporations and
 * alliances. Each list is kept in the store (one per character, corporation and alliance, shared
 * by everyone allowed to read it) and served from there: a page load waits on ESI only for a list
 * it has never read. A list older than its time is served as it is while it is read again in the
 * background, with its ETags, never before ESI's `Expires`. Who may see which list is decided on
 * every read from the account's characters as they are now.
 */
export class Standings {
  private readonly store: ContactListStore;
  private readonly ttl: number;
  private readonly refreshing = new Map<string, Promise<StoredContactList | null>>();
  /** Lists not to be asked for before this time (a failed read, a rate limit). */
  private readonly notBefore = new Map<string, number>();

  constructor(
    private readonly deps: {
      pilots: StandingPilots;
      contacts: ContactsSource;
      clock: Clock;
      /** Where lists are kept; in memory without one. */
      store?: ContactListStore;
      /** How long a list is served before it is read again; STANDINGS_TTL by default. */
      ttl?: number;
      /** Standings set by hand; without it there are none. */
      overrides?: Pick<IntelRepository, 'standingOverrides' | 'setStandingOverride'>;
      /** A contact list or token that could not be read (the read goes on without it). */
      onError?: (message: string) => void;
    },
  ) {
    this.store = deps.store ?? new MemoryContactListStore();
    this.ttl = deps.ttl ?? STANDINGS_TTL;
  }

  /** Sets the account's standing towards someone by hand; null goes back to contacts. */
  async set(actor: Actor | null, entityId: number, standing: number | null): Promise<StandingsDto> {
    const account = requireAccount(actor);
    if (!this.deps.overrides) throw new Error('standings cannot be set on this instance');
    const value = standing === null ? null : Math.max(-10, Math.min(10, standing));
    await this.deps.overrides.setStandingOverride(account.id, entityId, value, this.deps.clock.now());
    return this.forAccount(actor);
  }

  async forAccount(actor: Actor | null): Promise<StandingsDto> {
    const account = requireAccount(actor);
    const [characters, overrides] = await Promise.all([
      this.deps.pilots.characters(account.id),
      this.deps.overrides?.standingOverrides(account.id) ?? new Map<number, number>(),
    ]);
    const readable = readableLists(characters);
    const lists = new Map(
      (await this.store.lists([...readable.values()])).map((list) => [keyOf(list), list]),
    );
    const now = this.deps.clock.now();
    // Tokens asked for once per read, so one that fails is said once.
    const tokens = new Map<number, Promise<string | null>>();
    // A list never read is read now; a list that failed a moment ago waits for its retry.
    await Promise.all(
      [...readable.values()]
        .filter((owner) => !lists.has(keyOf(owner)) && this.mayAsk(owner, now))
        .map(async (owner) => {
          const list = await this.refresh(owner, undefined, tokens);
          if (list) lists.set(keyOf(owner), list);
        }),
    );
    // A list past its time is served as it is and read again behind the answer.
    for (const owner of readable.values()) {
      const list = lists.get(keyOf(owner));
      if (list && this.due(list, now)) void this.refresh(owner, list, tokens);
    }
    // Each character sees the lists it may read itself (as ESI would let it).
    const contactsOf = (pilot: StandingPilot, kind: ContactOwnerKind): Contact[] | null => {
      const id = ownerId(pilot, kind);
      if (id === null || !pilot.scopes.includes(CONTACT_SCOPES[kind])) return null;
      const list = lists.get(keyOf({ kind, id }));
      return list ? list.pages.flatMap((p) => p.contacts) : null;
    };
    const merged = mergeStandings(
      characters.map((c): CharacterContacts => ({
        characterId: c.id,
        corporationId: c.corporationId,
        allianceId: c.allianceId,
        character: contactsOf(c, 'character'),
        corporation: contactsOf(c, 'corporation'),
        alliance: contactsOf(c, 'alliance'),
      })),
    );
    const value: StandingsDto = {
      standings: [...merged].map(([id, standing]) => ({ id, standing })),
      missingScopes: characters.some(
        (c) => !Object.values(CONTACT_SCOPES).every((s) => c.scopes.includes(s)),
      ),
      overrides: [],
    };
    return withOverrides(value, overrides);
  }

  /**
   * Forgets the stored lists no linked character with a working token and the scope may read any
   * more (characters unlinked or revoked, members who left). Returns how many went.
   */
  async prune(): Promise<number> {
    if (!this.deps.pilots.everyone) return 0;
    const keep = readableLists(await this.deps.pilots.everyone());
    const gone = (await this.store.owners()).filter((owner) => !keep.has(keyOf(owner)));
    if (gone.length > 0) await this.store.remove(gone);
    for (const owner of gone) this.notBefore.delete(keyOf(owner));
    return gone.length;
  }

  private mayAsk(owner: ContactOwner, now: number): boolean {
    return (this.notBefore.get(keyOf(owner)) ?? 0) <= now;
  }

  private due(list: StoredContactList, now: number): boolean {
    return now >= Math.max(list.expiresAt, list.checkedAt + this.ttl) && this.mayAsk(list, now);
  }

  /** Reads a list from ESI (once at a time per list) and stores it; null when it could not be read. */
  private refresh(
    owner: Readable,
    known: StoredContactList | undefined,
    tokens: Map<number, Promise<string | null>>,
  ): Promise<StoredContactList | null> {
    const key = keyOf(owner);
    const running = this.refreshing.get(key);
    if (running) return running;
    const work = this.read(owner, known, tokens)
      .catch((error: unknown) => {
        this.failed(owner, 0, `${owner.kind} ${owner.id} contacts: ${describe(error)}`);
        return null;
      })
      .finally(() => this.refreshing.delete(key));
    this.refreshing.set(key, work);
    return work;
  }

  private async read(
    owner: Readable,
    known: StoredContactList | undefined,
    tokens: Map<number, Promise<string | null>>,
  ): Promise<StoredContactList | null> {
    // Any reader may read the list; one whose token fails leaves it to the next.
    for (const reader of owner.readers) {
      if (!tokens.has(reader)) {
        tokens.set(
          reader,
          this.deps.pilots.accessToken(reader).catch((error: unknown) => {
            this.deps.onError?.(`standings: token of character ${reader}: ${describe(error)}`);
            return null;
          }),
        );
      }
      const token = await tokens.get(reader)!;
      if (!token) continue;
      const result = await this.deps.contacts.contacts(
        { kind: owner.kind, id: owner.id },
        token,
        known?.pages,
      );
      if (!result.ok) {
        this.failed(owner, result.retryAt, `${owner.kind} ${owner.id} contacts: ${result.reason}`);
        return null;
      }
      const list: StoredContactList = {
        kind: owner.kind,
        id: owner.id,
        pages: result.data,
        checkedAt: this.deps.clock.now(),
        expiresAt: result.nextAt,
      };
      await this.store.save(list);
      this.notBefore.delete(keyOf(owner));
      return list;
    }
    this.failed(owner, 0, null);
    return null;
  }

  private failed(owner: ContactOwner, retryAt: number, message: string | null): void {
    this.notBefore.set(keyOf(owner), Math.max(retryAt, this.deps.clock.now() + RETRY));
    if (message) this.deps.onError?.(`standings: ${message}`);
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Standings set by hand win over the contacts'. */
function withOverrides(value: StandingsDto, overrides: ReadonlyMap<number, number>): StandingsDto {
  if (overrides.size === 0) return value;
  return {
    ...value,
    standings: [
      ...value.standings.filter((s) => !overrides.has(s.id)),
      ...[...overrides].map(([id, standing]) => ({ id, standing })),
    ],
    overrides: [...overrides.keys()],
  };
}
