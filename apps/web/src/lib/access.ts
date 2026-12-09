import {
  EVE_ACCESS_FEATURES,
  OptionalEveScope,
  routes,
  type CharacterDto,
  type EveAccessFeature,
  type MeDto,
} from '@darkbeacon/shared';

/*
 * A character's Access page, without the page: which features its EVE sign-in covers, what a
 * deep link asks to add, and what one sign-in asks EVE for. Pure, so it is tested without a
 * browser.
 */

const OPTIONAL = OptionalEveScope.options;

export const REQUIRED_FEATURES = EVE_ACCESS_FEATURES.filter((f) => f.extra === null);
export const OPTIONAL_FEATURES = EVE_ACCESS_FEATURES.filter(
  (f): f is EveAccessFeature & { extra: OptionalEveScope } => f.extra !== null,
);

/**
 * The features a character's sign-in covers now: required ones unless it was linked before they
 * were asked for (`missingScopes`), optional ones when their extra is granted. Nothing while the
 * sign-in has expired.
 */
export function enabledFeatures(
  character: Pick<CharacterDto, 'tokenValid' | 'missingScopes' | 'extras'>,
): Set<string> {
  if (!character.tokenValid) return new Set();
  const missing = new Set(character.missingScopes ?? []);
  const extras = new Set(character.extras ?? []);
  return new Set(
    EVE_ACCESS_FEATURES.filter((f) =>
      f.extra === null ? f.scopes.every((s) => !missing.has(s)) : extras.has(f.extra),
    ).map((f) => f.id),
  );
}

/**
 * What a character's Access page could still turn on: every feature its sign-in does not cover.
 * Nothing for an expired sign-in (the map's access notice says that) or a character without an EVE
 * grant (demo and fake characters carry no scopes).
 */
export function lockedFeatures(
  character: Pick<CharacterDto, 'tokenValid' | 'missingScopes' | 'extras'>,
): EveAccessFeature[] {
  if (!character.tokenValid || character.extras === undefined) return [];
  const enabled = enabledFeatures(character);
  return EVE_ACCESS_FEATURES.filter((f) => !enabled.has(f.id));
}

/** The character Darkbeacon acts as by default: the account's main, else the first linked. */
export function activeCharacter(me: MeDto | null | undefined): CharacterDto | null {
  const characters = me?.characters ?? [];
  return characters.find((c) => c.id === me?.account.mainCharacterId) ?? characters[0] ?? null;
}

/** Every optional extra: what a Grant access sign-in asks EVE for, on top of the required ones. */
export const ALL_EXTRAS: readonly OptionalEveScope[] = OPTIONAL;

/** What access unlocks, in a few words, for the one line on the Access page. */
export const UNLOCKS_LINE = 'Wallet balance, ship mass, citadels, jump planner skills and fatigue';

/**
 * Whether a character's sign-in lacks anything: expired, a required scope missing (linked before
 * it was asked for) or an optional extra not granted. Characters without an EVE grant (demo, fake)
 * have nothing to grant.
 */
export function needsAccess(
  character: Pick<CharacterDto, 'tokenValid' | 'missingScopes' | 'extras'>,
): boolean {
  if (character.extras === undefined) return !character.tokenValid;
  if (!character.tokenValid || (character.missingScopes ?? []).length > 0) return true;
  return ALL_EXTRAS.some((e) => !character.extras!.includes(e));
}

/** Every ESI scope that sign-in asks EVE for: the required ones and those of the extras. */
export function authorizeScopes(extras: readonly OptionalEveScope[]): string[] {
  return [
    ...REQUIRED_FEATURES.flatMap((f) => f.scopes),
    ...OPTIONAL_FEATURES.filter((f) => extras.includes(f.extra)).flatMap((f) => f.scopes),
  ];
}

export const ACCESS_PATH = '/characters/access';

/** The Access page: every character, or one (`characterId`), with its access state. */
export function accessHref(characterId?: number | null): string {
  return characterId
    ? `${ACCESS_PATH}?${new URLSearchParams({ character: String(characterId) })}`
    : ACCESS_PATH;
}

/** Where one EVE sign-in starts, coming back to `returnTo`. */
export function authorizeHref(returnTo: string, extras: readonly OptionalEveScope[]): string {
  const params = new URLSearchParams({ returnTo });
  if (extras.length > 0) params.set('extras', extras.join(','));
  return `${routes.auth.eveLogin.path}?${params}`;
}

/** Grant access: one EVE sign-in asking for every optional extra (so nothing granted is lost). */
export function grantHref(returnTo: string): string {
  return authorizeHref(returnTo, ALL_EXTRAS);
}
