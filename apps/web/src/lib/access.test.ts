import { describe, expect, it } from 'vitest';
import type { CharacterDto, MeDto } from '@darkbeacon/shared';
import {
  accessHref,
  activeCharacter,
  authorizeExtras,
  authorizeHref,
  authorizeScopes,
  enabledFeatures,
  lockedFeatures,
  lockedLabel,
  onlyBaseAccess,
  parseAdd,
  preselect,
  revokeLoses,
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

  it('preselects what is granted and what a feature asked to add, and reads only known extras', () => {
    expect(parseAdd('structures, nope,jumps')).toEqual(['structures', 'jumps']);
    expect(parseAdd(null)).toEqual([]);
    expect([...preselect(['wallet'], parseAdd('structures'))]).toEqual(['wallet', 'structures']);
  });

  it('asks EVE once for the picked access and everything already granted, so none is lost', () => {
    expect(authorizeExtras(['fatigue', 'structures'], ['wallet'])).toEqual([
      'wallet',
      'structures',
      'fatigue',
    ]);
    // Unticking a granted one here does not drop it: that is Revoke's job.
    expect(authorizeExtras([], ['wallet', 'assets'])).toEqual(['assets', 'wallet']);
    const scopes = authorizeScopes(['wallet', 'jumps']);
    expect(scopes).toContain('esi-location.read_location.v1');
    expect(scopes).toContain('esi-wallet.read_character_wallet.v1');
    expect(scopes).toContain('esi-skills.read_skills.v1');
    expect(scopes).not.toContain('esi-assets.read_assets.v1');
    expect(new Set(scopes).size).toBe(scopes.length);
  });

  it('says exactly which features revoking stops', () => {
    expect(revokeLoses(['wallet', 'fatigue']).map((f) => f.title)).toEqual([
      'Wallet balance',
      'Jump fatigue',
    ]);
    expect(revokeLoses([])).toEqual([]);
  });

  it('links to the page with features picked and the next characters, and signs in coming back to it', () => {
    expect(accessHref(9001, ['structures'], [9002, 9003])).toBe(
      '/characters/access?character=9001&add=structures&next=9002%2C9003',
    );
    expect(accessHref(9001)).toBe('/characters/access?character=9001');
    expect(authorizeHref('/characters/access?character=9001', ['wallet', 'jumps'])).toBe(
      '/api/auth/eve/login?returnTo=%2Fcharacters%2Faccess%3Fcharacter%3D9001&extras=wallet%2Cjumps',
    );
  });

  it('counts the features still locked: optional ones not granted and required ones linked before', () => {
    const ids = (c: Parameters<typeof lockedFeatures>[0]) => lockedFeatures(c).map((f) => f.id);
    expect(ids(character())).toEqual(['wallet', 'assets', 'structures', 'jumps', 'fatigue']);
    expect(ids(character({ extras: ['structures', 'jumps'] }))).toEqual(['wallet', 'assets', 'fatigue']);
    expect(ids(character({ extras: ['wallet', 'assets', 'structures', 'jumps', 'fatigue'] }))).toEqual([]);
    // Linked before standings were asked for: they are locked too, and the page grants them.
    expect(
      ids(
        character({
          extras: ['wallet', 'assets', 'structures', 'jumps', 'fatigue'],
          missingScopes: ['esi-alliances.read_contacts.v1'],
        }),
      ),
    ).toEqual(['standings']);
    // An expired sign-in is the top bar's Re-link; a fake character has no grant to extend.
    expect(ids(character({ tokenValid: false }))).toEqual([]);
    expect(ids({ tokenValid: true })).toEqual([]);
    expect(lockedLabel(1)).toBe('1 feature locked');
    expect(lockedLabel(5)).toBe('5 features locked');
  });

  it('knows a character signed in with only the basics, and which character is active', () => {
    expect(onlyBaseAccess(character())).toBe(true);
    expect(onlyBaseAccess(character({ extras: ['wallet'] }))).toBe(false);
    expect(onlyBaseAccess(character({ tokenValid: false }))).toBe(false);
    expect(onlyBaseAccess({ tokenValid: true })).toBe(false);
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

  it('opens the page from a feature with only that feature added to what is granted', () => {
    const href = new URL(accessHref(9001, ['fatigue']), 'http://localhost');
    expect(href.pathname).toBe('/characters/access');
    expect(href.searchParams.get('character')).toBe('9001');
    const ticked = preselect(['wallet', 'jumps'], parseAdd(href.searchParams.get('add')));
    expect([...ticked]).toEqual(['wallet', 'jumps', 'fatigue']);
    // One sign-in for it asks for the union: what was granted and the feature.
    expect(authorizeExtras(ticked, ['wallet', 'jumps'])).toEqual(['wallet', 'jumps', 'fatigue']);
  });
});
