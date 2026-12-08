import {
  EVE_ACCESS_FEATURES,
  OptionalEveScope,
  routes,
  type CharacterDto,
  type EveAccessFeature,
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

/** The extras named in a deep link (`?add=jumps,structures`); anything else is ignored. */
export function parseAdd(value: string | null | undefined): OptionalEveScope[] {
  const names = new Set((value ?? '').split(',').map((v) => v.trim()));
  return OPTIONAL.filter((e) => names.has(e));
}

/**
 * What the page starts with: what the character already granted, and what the link asks to add.
 * Granted ones stay on: this page never drops access (that is Revoke, on its own).
 */
export function preselect(
  granted: readonly OptionalEveScope[],
  add: readonly OptionalEveScope[],
): Set<OptionalEveScope> {
  return new Set([...granted, ...add]);
}

/**
 * The extras one EVE sign-in asks for: the picked ones and everything already granted, so a
 * sign-in to add access never loses any (EVE replaces the grant with what it is asked for). In a
 * stable order.
 */
export function authorizeExtras(
  picked: Iterable<OptionalEveScope>,
  granted: readonly OptionalEveScope[],
): OptionalEveScope[] {
  const all = new Set([...picked, ...granted]);
  return OPTIONAL.filter((e) => all.has(e));
}

/** Every ESI scope that sign-in asks EVE for: the required ones and those of the extras. */
export function authorizeScopes(extras: readonly OptionalEveScope[]): string[] {
  return [
    ...REQUIRED_FEATURES.flatMap((f) => f.scopes),
    ...OPTIONAL_FEATURES.filter((f) => extras.includes(f.extra)).flatMap((f) => f.scopes),
  ];
}

/** What revoking optional access stops: the optional features the character has now. */
export function revokeLoses(granted: readonly OptionalEveScope[]): EveAccessFeature[] {
  return OPTIONAL_FEATURES.filter((f) => granted.includes(f.extra));
}

/**
 * A character's Access page, with features to add picked (a feature's own prompt) and, after it,
 * the next characters to give the same selection, one sign-in each.
 */
export function accessHref(
  characterId: number,
  add: readonly OptionalEveScope[] = [],
  next: readonly number[] = [],
): string {
  const params = new URLSearchParams({ character: String(characterId) });
  if (add.length > 0) params.set('add', add.join(','));
  if (next.length > 0) params.set('next', next.join(','));
  return `/characters/access?${params}`;
}

/** Where one EVE sign-in for the page starts, coming back to it. */
export function authorizeHref(returnTo: string, extras: readonly OptionalEveScope[]): string {
  const params = new URLSearchParams({ returnTo });
  if (extras.length > 0) params.set('extras', extras.join(','));
  return `${routes.auth.eveLogin.path}?${params}`;
}
