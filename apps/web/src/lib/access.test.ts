import { describe, expect, it } from 'vitest';
import type { CharacterDto, MeDto } from '@darkbeacon/shared';
import {
  ACCESS_PATH,
  accessHref,
  activeCharacter,
  ALL_EXTRAS,
  authorizeHref,
  authorizeScopes,
  enabledFeatures,
  grantHref,
  lockedFeatures,
  needsAccess,
  UNLOCKS_LINE,
} from './access';

const character = (over: Partial<CharacterDto> = {}) => ({
  tokenValid: true,
  missingScopes: [] as string[],
  extras: [] as CharacterDto['extras'],
  ...over,
});

describe('character access', () => {
  it('marks every feature the sign-in covers as on', () => {
    expect([...enabledFeatures(character({ extras: ['wallet', 'jumps'] }))]).toEqual([
      'tracking',
      'waypoints',
      'search',
      'standings',
      'corporationStructures',
      'wallet',
      'jumps',
    ]);
    // Linked before standings were asked for: those are off until it signs in again.
    const old = enabledFeatures(character({ missingScopes: ['esi-alliances.read_contacts.v1'] }));
    expect(old.has('standings')).toBe(false);
    expect(old.has('tracking')).toBe(true);
    expect(enabledFeatures(character({ tokenValid: false, extras: ['wallet'] })).size).toBe(0);
  });

  it('counts the features still locked: optional ones not granted and required ones linked before', () => {
    const ids = (c: Parameters<typeof lockedFeatures>[0]) => lockedFeatures(c).map((f) => f.id);
    expect(ids(character())).toEqual(['wallet', 'assets', 'structures', 'jumps', 'fatigue', 'notifications']);
    expect(ids(character({ extras: ['structures', 'jumps'] }))).toEqual([
      'wallet',
      'assets',
      'fatigue',
      'notifications',
    ]);
    expect(
      ids(character({ extras: ['wallet', 'assets', 'structures', 'jumps', 'fatigue', 'notifications'] })),
    ).toEqual([]);
    // Linked before standings were asked for: they are locked too, and the page grants them.
    expect(
      ids(
        character({
          extras: ['wallet', 'assets', 'structures', 'jumps', 'fatigue', 'notifications'],
          missingScopes: ['esi-alliances.read_contacts.v1'],
        }),
      ),
    ).toEqual(['standings']);
    // An expired sign-in is the map's access notice; a fake character has no grant to extend.
    expect(ids(character({ tokenValid: false }))).toEqual([]);
    expect(ids({ tokenValid: true })).toEqual([]);
  });

  it('grants with one sign-in asking for every optional access and the required ones', () => {
    const href = new URL(grantHref('/m/home'), 'http://localhost');
    expect(href.pathname).toBe('/api/auth/eve/login');
    expect(href.searchParams.get('returnTo')).toBe('/m/home');
    expect(href.searchParams.get('extras')?.split(',')).toEqual([...ALL_EXTRAS]);
    const scopes = authorizeScopes(ALL_EXTRAS);
    expect(scopes).toContain('esi-location.read_location.v1');
    expect(scopes).toContain('esi-wallet.read_character_wallet.v1');
    expect(scopes).toContain('esi-skills.read_skills.v1');
    expect(new Set(scopes).size).toBe(scopes.length);
    expect(authorizeHref('/x', [])).toBe('/api/auth/eve/login?returnTo=%2Fx');
    expect(accessHref(9001)).toBe('/characters/access?character=9001');
    expect(accessHref()).toBe(ACCESS_PATH);
    expect(UNLOCKS_LINE).toBe('Wallet balance, ship mass, citadels, jump planner skills and fatigue');
  });

  it('knows a character lacking access: expired, linked before a scope was asked for, or an extra not granted', () => {
    const all = [...ALL_EXTRAS];
    expect(needsAccess(character({ extras: all }))).toBe(false);
    expect(needsAccess(character({ extras: ['wallet'] }))).toBe(true);
    expect(needsAccess(character({ extras: all, missingScopes: ['esi-alliances.read_contacts.v1'] }))).toBe(
      true,
    );
    expect(needsAccess(character({ extras: all, tokenValid: false }))).toBe(true);
    // A character without an EVE grant (demo) has nothing to grant.
    expect(needsAccess({ tokenValid: true })).toBe(false);
  });

  it('knows which character is active', () => {
    const me = (mainCharacterId: number | null) =>
      ({
        account: { mainCharacterId },
        characters: [
          { id: 1, name: 'Alt' },
          { id: 2, name: 'Main' },
        ],
      }) as unknown as MeDto;
    expect(activeCharacter(me(2))?.name).toBe('Main');
    expect(activeCharacter(me(null))?.name).toBe('Alt');
    expect(activeCharacter(null)).toBeNull();
  });
});
