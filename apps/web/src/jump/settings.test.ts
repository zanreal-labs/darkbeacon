// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, SETTINGS_KEY } from './settings';

const save = (value: object) => window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(value));

describe('loadSettings', () => {
  beforeEach(() => window.localStorage.clear());

  it('starts in the jump mode, landing at NPC stations', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toMatchObject({ version: 5, mode: 'jump', landAt: ['station'] });
  });

  it('keeps the travel mode saved by this version', () => {
    save({ version: 5, mode: 'travel', ship: 'Ark' });
    expect(loadSettings()).toMatchObject({ version: 5, mode: 'travel', ship: 'Ark' });
  });

  it('reads settings saved before the travel mode as the jump mode, the rest kept', () => {
    save({ version: 3, ship: 'Avatar', preferStations: false, mode: 'travel' });
    expect(loadSettings()).toMatchObject({ version: 5, mode: 'jump', ship: 'Avatar', landAt: [] });
    save({ version: 4, mode: 'warp' });
    expect(loadSettings().mode).toBe('jump');
  });

  it('reads the station switch of older saves as where to land', () => {
    save({ version: 4, mode: 'travel', preferStations: true });
    const on = loadSettings();
    expect(on).toMatchObject({ version: 5, mode: 'travel', landAt: ['station'] });
    expect(on).not.toHaveProperty('preferStations');
    save({ version: 4, preferStations: false });
    expect(loadSettings().landAt).toEqual([]);
    // Before version 2 landing at stations was off only because it was the default.
    save({ version: 1, preferStations: false });
    expect(loadSettings().landAt).toEqual(['station']);
  });

  it('keeps the kinds of this version in the order they are offered, and drops unknown ones', () => {
    save({ version: 5, landAt: ['fortizar', 'citadel', 'keepstar'] });
    expect(loadSettings().landAt).toEqual(['keepstar', 'fortizar']);
    save({ version: 5, landAt: [] });
    expect(loadSettings().landAt).toEqual([]);
    save({ version: 5, landAt: 'keepstar' });
    expect(loadSettings().landAt).toEqual(['station']);
  });
});
