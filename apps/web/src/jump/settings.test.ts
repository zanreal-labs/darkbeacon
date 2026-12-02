// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, SETTINGS_KEY } from './settings';

const save = (value: object) => window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(value));

describe('loadSettings', () => {
  beforeEach(() => window.localStorage.clear());

  it('starts in the jump mode, with no filter', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toMatchObject({ version: 6, mode: 'jump', filter: [], holes: true });
  });

  it('shows the Thera and Turnur holes unless turned off', () => {
    save({ version: 6 });
    expect(loadSettings().holes).toBe(true);
    save({ version: 6, holes: false });
    expect(loadSettings().holes).toBe(false);
  });

  it('keeps the travel mode saved by this version', () => {
    save({ version: 6, mode: 'travel', ship: 'Ark' });
    expect(loadSettings()).toMatchObject({ version: 6, mode: 'travel', ship: 'Ark' });
  });

  it('reads settings saved before the travel mode as the jump mode, the rest kept', () => {
    save({ version: 3, ship: 'Avatar', preferStations: false, mode: 'travel' });
    expect(loadSettings()).toMatchObject({ version: 6, mode: 'jump', ship: 'Avatar', filter: [] });
    save({ version: 4, mode: 'warp' });
    expect(loadSettings().mode).toBe('jump');
  });

  it('takes no filter from where older saves preferred to land', () => {
    save({ version: 5, landAt: ['keepstar'], preferStations: true });
    const old = loadSettings();
    expect(old.filter).toEqual([]);
    expect(old).not.toHaveProperty('landAt');
    expect(old).not.toHaveProperty('preferStations');
  });

  it('keeps the kinds of this version in the order they are offered, and drops unknown ones', () => {
    save({ version: 6, filter: ['fortizar', 'citadel', 'keepstar'] });
    expect(loadSettings().filter).toEqual(['keepstar', 'fortizar']);
    save({ version: 6, filter: 'keepstar' });
    expect(loadSettings().filter).toEqual([]);
  });
});
