import { describe, expect, it } from 'vitest';
import {
  normalizeSiteCheck,
  siteAlertOf,
  SiteAlerts,
  siteCheckCategoryOf,
  SiteChecks,
  type SiteCheckDto,
} from './site-checks.js';

const check = (extra: Partial<SiteCheckDto>): SiteCheckDto => ({
  id: 'c',
  group: 'gas',
  name: null,
  maxJumps: 3,
  ...extra,
});

describe('site check categories typed as names', () => {
  it('knows a category as pilots and the EVE client write it', () => {
    for (const text of ['gas', 'Gas', 'Gas site', 'gas sites', '  GAS   Site ', 'Gas Site'])
      expect(siteCheckCategoryOf(text)).toBe('gas');
    expect(siteCheckCategoryOf('Relic Site')).toBe('relic');
    expect(siteCheckCategoryOf('combat sites')).toBe('combat');
    expect(siteCheckCategoryOf('Any site')).toBe('any');
    expect(siteCheckCategoryOf('sites')).toBe('any');
  });

  it('leaves real site names alone, even ones that start with a category', () => {
    for (const text of ['Rampant', 'Perimeter Reservoir', 'Gas reservoir', 'Data center', 'Ore Prospecting'])
      expect(siteCheckCategoryOf(text)).toBeNull();
  });
});

describe('a check as it is meant', () => {
  it('drops a name that only repeats a category, as the stored check had it', () => {
    expect(normalizeSiteCheck({ id: '88a50b86', group: 'gas', name: 'Gas site', maxJumps: 3 })).toEqual({
      id: '88a50b86',
      group: 'gas',
      name: null,
      maxJumps: 3,
    });
    // Another category's word filters nothing either: the chosen category stands.
    expect(normalizeSiteCheck(check({ group: 'relic', name: 'data site' }))).toMatchObject({
      group: 'relic',
      name: null,
    });
    expect(normalizeSiteCheck(check({ name: 'any site' }))).toMatchObject({ group: 'gas', name: null });
  });

  it('turns a name-only check that names a category into a check of it', () => {
    expect(normalizeSiteCheck(check({ group: null, name: 'Relic sites' }))).toMatchObject({
      group: 'relic',
      name: null,
    });
    // "Any site" with no category stays as typed: a check needs a category or a name.
    expect(normalizeSiteCheck(check({ group: null, name: 'any site' }))).toMatchObject({
      group: null,
      name: 'any site',
    });
  });

  it('keeps real names, trimmed, and reads a blank name as none', () => {
    const rampant = check({ group: 'combat', name: 'Rampant' });
    expect(normalizeSiteCheck(rampant)).toBe(rampant);
    expect(normalizeSiteCheck(check({ name: '  Barren ' }))).toMatchObject({ name: 'Barren' });
    expect(normalizeSiteCheck(check({ name: '   ' }))).toMatchObject({ name: null });
  });

  it('gives checks that still pass validation', () => {
    const meant = [
      check({ id: 'a', name: 'Gas site' }),
      check({ id: 'b', group: null, name: 'Data' }),
      check({ id: 'c', group: null, name: 'Rampant' }),
    ].map(normalizeSiteCheck);
    expect(SiteChecks.safeParse(meant).success).toBe(true);
  });
});

describe('siteAlertOf', () => {
  const alerts = ['Rampant Drone Fabricator', 'Vast Frontier'];
  it('finds the alert in a scanned site name, any case', () => {
    expect(siteAlertOf({ group: 'combat', name: 'rampant drone fabricator' }, alerts)).toBe(
      'Rampant Drone Fabricator',
    );
    expect(siteAlertOf({ group: 'gas', name: 'Vast Frontier Reservoir' }, alerts)).toBe('Vast Frontier');
  });
  it('says nothing for wormholes, unscanned or unnamed signatures and maps without alerts', () => {
    expect(siteAlertOf({ group: 'wormhole', name: 'Rampant Drone Fabricator' }, alerts)).toBeNull();
    expect(siteAlertOf({ group: 'unknown', name: null }, alerts)).toBeNull();
    expect(siteAlertOf({ group: 'combat', name: null }, alerts)).toBeNull();
    expect(siteAlertOf({ group: 'combat', name: 'Rampant Drone Fabricator' }, undefined)).toBeNull();
  });
});

describe('SiteAlerts', () => {
  it('drops blanks and repeats', () => {
    expect(SiteAlerts.parse([' Rampant ', '', 'rampant', 'Vast'])).toEqual(['Rampant', 'Vast']);
  });
});
