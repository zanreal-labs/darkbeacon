import {
  ConflictError,
  ForbiddenError,
  INSTANCE_STREAM,
  newEvent,
  NotFoundError,
  actorRef,
  requireAccount,
  requireInstanceRole,
  ValidationError,
  type Actor,
  type ActorRef,
  type Clock,
  type EventLog,
  type UnitOfWork,
} from '@darkbeacon/core';
import type { CharacterTokens, LinkedCharacter } from '../domain/account.js';
import { ExternalAuthError } from '../domain/errors.js';
import type { PendingAuth } from '../domain/pending-auth.js';
import {
  addStrike,
  EVE_SCOPES,
  EVE_SEARCH_SCOPE,
  linkScopes,
  TOKEN_REFRESH_MARGIN_MS,
  TOKEN_STRIKES,
  type OptionalEveScope,
  type TokenStrikes,
} from '../domain/rules.js';
import type { CharacterRepository } from '../ports/character-repository.js';
import type { EveSso, EveTokenSet } from '../ports/eve-sso.js';
import { accountChanged, IDENTITY_ACTOR } from './events.js';
import { asAuthFailure, beginPendingAuth, checkPendingAuth, requireConfigured } from './pending.js';

export interface CharacterDeps {
  /** Null when EVE SSO is not configured. */
  eve: EveSso | null;
  characters: CharacterRepository;
  uow: UnitOfWork;
  events: EventLog;
  clock: Clock;
  redirectUri: string;
}

/** EVE characters: linking through EVE SSO, unlinking, and fresh ESI tokens for tracking. */
export class CharacterService {
  private readonly refreshing = new Map<number, Promise<string | null>>();
  /** Refresh refusals per character; a token is given up after TOKEN_STRIKES of them. */
  private readonly strikes = new Map<number, TokenStrikes>();

  constructor(private readonly deps: CharacterDeps) {}

  get enabled(): boolean {
    return this.deps.eve !== null;
  }

  /**
   * Starts linking a character (or linking it again). `extras` asks for opt-in scopes on top of
   * the required ones; a character linked again without them loses the extras it had.
   */
  async startLink(
    actor: Actor | null,
    returnTo: unknown,
    extras: readonly OptionalEveScope[] = [],
  ): Promise<{ url: string; pending: PendingAuth }> {
    const account = requireAccount(actor);
    const eve = requireConfigured(this.deps.eve, 'EVE');
    const { pending, codeChallenge } = await beginPendingAuth(this.deps.clock, {
      kind: 'eve',
      accountId: account.id,
      returnTo,
    });
    const url = eve.authorizationUrl({
      state: pending.state,
      codeChallenge,
      redirectUri: this.deps.redirectUri,
      scopes: linkScopes(extras),
    });
    return { url, pending };
  }

  /**
   * Finishes EVE SSO and links the character. A character belongs to one account: linking one
   * that another account holds is refused, unless it changed EVE owner since (new owner hash).
   */
  async completeLink(
    actor: Actor | null,
    input: { code: string | undefined; state: string | undefined; pending: PendingAuth | null },
  ): Promise<{ character: LinkedCharacter; returnTo: string }> {
    const account = requireAccount(actor);
    const eve = requireConfigured(this.deps.eve, 'EVE');
    const pending = checkPendingAuth(this.deps.clock, 'eve', input.pending, input.state);
    if (pending.accountId !== account.id)
      throw new ForbiddenError('This link was started by another account');
    if (!input.code) throw new ValidationError('EVE SSO did not return an authorization code');

    const tokens = await asAuthFailure(
      eve.exchangeCode({
        code: input.code,
        codeVerifier: pending.codeVerifier,
        redirectUri: this.deps.redirectUri,
      }),
    );
    const { identity } = tokens;
    const affiliation = await eve.affiliation(identity.characterId);

    const character = await this.deps.uow.transaction(async () => {
      const existing = await this.deps.characters.findById(identity.characterId);
      if (existing && existing.accountId !== account.id && existing.ownerHash === identity.ownerHash) {
        throw new ConflictError(
          `${identity.characterName} is already linked to another account. Unlink it there first.`,
        );
      }
      const now = this.deps.clock.now();
      if (existing && existing.accountId !== account.id) {
        // Sold: the former owner's maps must stop seeing this character through them.
        await this.left(existing, { kind: 'account', id: account.id });
      }
      const character: LinkedCharacter = {
        id: identity.characterId,
        accountId: account.id,
        name: identity.characterName,
        corporationId: affiliation.corporationId,
        allianceId: affiliation.allianceId,
        ownerHash: identity.ownerHash,
        tokenValid: true,
        linkedAt: existing?.accountId === account.id ? existing.linkedAt : now,
        updatedAt: now,
      };
      await this.deps.characters.upsert(character);
      await this.deps.characters.saveTokens(character.id, storedTokens(tokens));
      // A new character may match access rules (its corporation, alliance or itself).
      if (existing?.accountId !== account.id) {
        await this.deps.events.append([accountChanged(account.id, { kind: 'account', id: account.id }, now)]);
      }
      return character;
    });
    return { character, returnTo: pending.returnTo };
  }

  /** Starts signing in with an EVE character (the caller checks the instance's login method). */
  async startSignIn(returnTo: unknown, invite?: unknown): Promise<{ url: string; pending: PendingAuth }> {
    const eve = requireConfigured(this.deps.eve, 'EVE');
    const { pending, codeChallenge } = await beginPendingAuth(this.deps.clock, {
      kind: 'eve-signin',
      accountId: null,
      returnTo,
      invite,
    });
    const url = eve.authorizationUrl({
      state: pending.state,
      codeChallenge,
      redirectUri: this.deps.redirectUri,
      scopes: [...EVE_SCOPES],
    });
    return { url, pending };
  }

  /**
   * Finishes an EVE sign-in. The character decides the account:
   * - a character linked to an account (same EVE owner) opens that account;
   * - otherwise, someone already signed in gets it attached to their account;
   * - otherwise a new account is created for it (`createAccount`).
   * A character that changed EVE owner since it was linked (sold) counts as unknown.
   */
  async completeSignIn(
    input: { code: string | undefined; state: string | undefined; pending: PendingAuth | null },
    options: {
      signedInAccountId: string | null;
      createAccount(
        character: { id: number; name: string; corporationId: number; allianceId: number | null },
        invite: string | null,
      ): Promise<{ id: string }>;
    },
  ): Promise<{ accountId: string; character: LinkedCharacter; created: boolean; returnTo: string }> {
    const eve = requireConfigured(this.deps.eve, 'EVE');
    const pending = checkPendingAuth(this.deps.clock, 'eve-signin', input.pending, input.state);
    if (!input.code) throw new ValidationError('EVE SSO did not return an authorization code');
    const tokens = await asAuthFailure(
      eve.exchangeCode({
        code: input.code,
        codeVerifier: pending.codeVerifier,
        redirectUri: this.deps.redirectUri,
      }),
    );
    const { identity } = tokens;
    const affiliation = await eve.affiliation(identity.characterId);
    const stored = await this.signInTokens(eve, tokens);

    return this.deps.uow.transaction(async () => {
      const existing = await this.deps.characters.findById(identity.characterId);
      const now = this.deps.clock.now();
      let accountId: string;
      let created = false;
      if (existing && existing.ownerHash === identity.ownerHash) {
        accountId = existing.accountId;
      } else {
        if (existing) {
          // Sold: the former owner's account and maps must stop seeing it.
          await this.left(existing, IDENTITY_ACTOR);
        }
        if (options.signedInAccountId) {
          accountId = options.signedInAccountId;
        } else {
          accountId = (
            await options.createAccount(
              {
                id: identity.characterId,
                name: identity.characterName,
                corporationId: affiliation.corporationId,
                allianceId: affiliation.allianceId,
              },
              pending.invite ?? null,
            )
          ).id;
          created = true;
        }
      }
      const character: LinkedCharacter = {
        id: identity.characterId,
        accountId,
        name: identity.characterName,
        corporationId: affiliation.corporationId,
        allianceId: affiliation.allianceId,
        ownerHash: identity.ownerHash,
        tokenValid: true,
        linkedAt: existing?.accountId === accountId ? existing.linkedAt : now,
        updatedAt: now,
      };
      await this.deps.characters.upsert(character);
      await this.deps.characters.saveTokens(character.id, stored);
      if (
        existing?.accountId !== accountId ||
        existing?.corporationId !== character.corporationId ||
        existing?.allianceId !== character.allianceId
      ) {
        await this.deps.events.append([accountChanged(accountId, IDENTITY_ACTOR, now)]);
      }
      return { accountId, character, created, returnTo: pending.returnTo };
    });
  }

  /**
   * What an EVE sign-in stores for the character. Sign-in asks EVE for the required scopes only
   * (the character is picked on EVE's page, after the request is made), so its token may hold
   * fewer than the character granted before, and storing it would drop the rest. A sign-in never
   * narrows a grant: while the stored grant still refreshes and covers the new token, it is kept
   * (refreshed), even one given up as expired. When EVE refuses it, the new token is stored and
   * the scopes it lacks are recorded (`droppedScopes`) so they are asked for again. When EVE
   * cannot be asked right now, a working stored grant stays as it is.
   */
  private async signInTokens(eve: EveSso, tokens: EveTokenSet): Promise<CharacterTokens> {
    const { identity } = tokens;
    const existing = await this.deps.characters.findById(identity.characterId);
    // A sold character (new EVE owner) starts afresh; an expired grant is tried once more below.
    if (!existing || existing.ownerHash !== identity.ownerHash) return storedTokens(tokens);
    // EVE rotates refresh tokens: let a refresh already running for the character finish first.
    await this.refreshing.get(identity.characterId)?.catch(() => null);
    const stored = await this.deps.characters.getTokens(identity.characterId);
    if (!stored) return storedTokens(tokens);
    const lacking = [...new Set([...stored.scopes, ...(stored.droppedScopes ?? [])])].filter(
      (scope) => !identity.scopes.includes(scope),
    );
    if (lacking.length === 0) return storedTokens(tokens);
    let wider: EveTokenSet;
    try {
      wider = await eve.refresh(stored.refreshToken);
    } catch (error) {
      if (error instanceof ExternalAuthError || !existing.tokenValid) return storedTokens(tokens, lacking);
      return stored;
    }
    const covers =
      wider.identity.characterId === identity.characterId &&
      identity.scopes.every((scope) => wider.identity.scopes.includes(scope));
    if (!covers) return storedTokens(tokens, lacking);
    this.strikes.delete(identity.characterId);
    return storedTokens(wider, stored.droppedScopes);
  }

  /**
   * A character of the account whose token may use ESI search (the main one first), with a
   * fresh access token; null when none may. `characters` says whether the account has any.
   */
  async searchToken(
    accountId: string,
    mainCharacterId: number | null | undefined,
  ): Promise<{ token: { characterId: number; accessToken: string } | null; characters: number }> {
    const characters = (await this.deps.characters.listForAccount(accountId)).filter((c) => c.tokenValid);
    const scopes = await this.deps.characters.scopesOf(characters.map((c) => c.id));
    const able = characters
      .filter((c) => scopes.get(c.id)?.includes(EVE_SEARCH_SCOPE))
      .sort((a, b) => Number(b.id === mainCharacterId) - Number(a.id === mainCharacterId));
    for (const character of able) {
      const accessToken = await this.accessToken(character.id);
      if (accessToken)
        return { token: { characterId: character.id, accessToken }, characters: characters.length };
    }
    return { token: null, characters: characters.length };
  }

  async unlink(actor: Actor | null, characterId: number): Promise<void> {
    const account = requireAccount(actor);
    await this.deps.uow.transaction(async () => {
      const character = await this.deps.characters.findById(characterId);
      if (character?.accountId !== account.id) throw new NotFoundError('Character');
      await this.deps.characters.delete(characterId);
      await this.left(character, { kind: 'account', id: account.id });
    });
  }

  listForAccount(accountId: string): Promise<LinkedCharacter[]> {
    return this.deps.characters.listForAccount(accountId);
  }

  /** Every linked character of the instance (instance admins). */
  async adminList(actor: Actor | null): Promise<LinkedCharacter[]> {
    requireInstanceRole(actor, 'admin');
    return this.deps.characters.listAll();
  }

  /**
   * An instance admin takes a character off its account (Wanderer's admin unlink): its tracking
   * and the map access it gave stop, and its owner can link it again with EVE SSO.
   */
  async adminUnlink(actor: Actor | null, characterId: number): Promise<void> {
    const admin = requireInstanceRole(actor, 'admin');
    await this.deps.uow.transaction(async () => {
      const character = await this.deps.characters.findById(characterId);
      if (!character) throw new NotFoundError('Character');
      await this.deps.characters.delete(characterId);
      await this.left(character, actorRef(admin));
    });
  }

  /** Linked characters by id, with their corporation and alliance; unknown ids are left out. */
  linked(characterIds: readonly number[]): Promise<LinkedCharacter[]> {
    return this.deps.characters.findMany([...new Set(characterIds)]);
  }

  /** Name and owner account of a linked character (CharacterTokenSource of tracking). */
  async character(characterId: number): Promise<{ name: string; accountId: string } | null> {
    const character = await this.deps.characters.findById(characterId);
    return character ? { name: character.name, accountId: character.accountId } : null;
  }

  /**
   * Linked characters of the whole instance with a working token whose grant holds every one of
   * `scopes`, for reads any such character may make for everyone (public structures).
   */
  async withScopes(scopes: readonly string[]): Promise<number[]> {
    const characters = (await this.deps.characters.listAll()).filter((c) => c.tokenValid);
    const granted = await this.deps.characters.scopesOf(characters.map((c) => c.id));
    return characters
      .filter((c) => scopes.every((scope) => granted.get(c.id)?.includes(scope)))
      .map((c) => c.id);
  }

  /**
   * Every linked character of the instance with a working token: its affiliation and the scopes
   * its grant holds (in one read, no secrets), for data kept per character, corporation or alliance.
   */
  async withGrants(): Promise<
    Array<{ id: number; corporationId: number; allianceId: number | null; scopes: string[] }>
  > {
    const characters = (await this.deps.characters.listAll()).filter((c) => c.tokenValid);
    const granted = await this.deps.characters.scopesOf(characters.map((c) => c.id));
    return characters.map((c) => ({
      id: c.id,
      corporationId: c.corporationId,
      allianceId: c.allianceId,
      scopes: granted.get(c.id) ?? [],
    }));
  }

  /** ESI scopes the character's stored grant holds; empty without a working token. */
  async scopes(characterId: number): Promise<string[]> {
    const character = await this.deps.characters.findById(characterId);
    if (!character?.tokenValid) return [];
    return (await this.deps.characters.getTokens(characterId))?.scopes ?? [];
  }

  /**
   * A valid ESI access token, refreshed when it is about to expire. EVE rotates refresh tokens,
   * so concurrent callers share one refresh. Null when the character has no working token.
   */
  accessToken(characterId: number): Promise<string | null> {
    const running = this.refreshing.get(characterId);
    if (running) return running;
    const work = this.freshToken(characterId).finally(() => this.refreshing.delete(characterId));
    this.refreshing.set(characterId, work);
    return work;
  }

  /**
   * The refresh and affiliation calls take a while, and the character may be unlinked or
   * claimed by another account meanwhile; the results are only stored while it still belongs
   * to the account it was read for.
   */
  private async freshToken(characterId: number): Promise<string | null> {
    const character = await this.deps.characters.findById(characterId);
    if (!character?.tokenValid) return null;
    const tokens = await this.deps.characters.getTokens(characterId);
    if (!tokens) return null;
    if (tokens.expiresAt - TOKEN_REFRESH_MARGIN_MS > this.deps.clock.now()) return tokens.accessToken;
    if (!this.deps.eve) return null;

    let refreshed: EveTokenSet;
    try {
      refreshed = await this.deps.eve.refresh(tokens.refreshToken);
    } catch (error) {
      if (!(error instanceof ExternalAuthError)) throw error;
      // EVE refuses a refresh now and then; only repeated refusals mean the grant is gone.
      const strikes = addStrike(this.strikes.get(characterId), this.deps.clock.now());
      if (strikes.count < TOKEN_STRIKES.max) {
        this.strikes.set(characterId, strikes);
        return null;
      }
      this.strikes.delete(characterId);
      await this.deps.characters.updateState(characterId, character.accountId, {
        tokenValid: false,
        updatedAt: this.deps.clock.now(),
      });
      return null;
    }
    this.strikes.delete(characterId);
    // Corporation and alliance feed access rules; keep them current while the character is used.
    const affiliation = await this.deps.eve.affiliation(characterId).catch(() => null);
    return this.deps.uow.transaction(async () => {
      const kept = await this.deps.characters.updateState(characterId, character.accountId, {
        ...affiliation,
        updatedAt: this.deps.clock.now(),
      });
      if (!kept) return null;
      await this.deps.characters.saveTokens(characterId, storedTokens(refreshed, tokens.droppedScopes));
      if (
        affiliation &&
        (affiliation.corporationId !== character.corporationId ||
          affiliation.allianceId !== character.allianceId)
      ) {
        await this.deps.events.append([
          accountChanged(character.accountId, IDENTITY_ACTOR, this.deps.clock.now()),
        ]);
      }
      return refreshed.accessToken;
    });
  }

  /** The character no longer belongs to its account: tracking and map access must follow. */
  private async left(character: LinkedCharacter, actor: ActorRef): Promise<void> {
    const now = this.deps.clock.now();
    await this.deps.events.append([
      newEvent({
        stream: INSTANCE_STREAM,
        type: 'character.unlinked',
        actor,
        data: { characterId: character.id },
        occurredAt: now,
      }),
      accountChanged(character.accountId, actor, now),
    ]);
  }
}

/**
 * The tokens to store, with the scopes a sign-in lost (`dropped`) minus those the token holds.
 * Without `dropped` (linking, which asks for exactly what the owner chose) the record is cleared.
 */
function storedTokens(tokens: EveTokenSet, dropped: readonly string[] = []): CharacterTokens {
  const droppedScopes = dropped.filter((scope) => !tokens.identity.scopes.includes(scope));
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: tokens.expiresAt,
    scopes: tokens.identity.scopes,
    ...(droppedScopes.length > 0 ? { droppedScopes } : {}),
  };
}
