import { describe, expect, it } from 'vitest';
import { fitMass } from '@darkbeacon/mapping';
import { jumpMass } from '@darkbeacon/shared';
import { StaticUniverseCatalog } from './static-universe-catalog.js';

/*
 * The masses the roll planner and "Log a jump" use, against the game's own numbers. Hull masses
 * are each type's `mass` as ESI answers GET /universe/types/{id} (every one of the 570 ship types
 * of the dataset checked, 2026-12-08: none differs). Module numbers are dogma attributes of the
 * same answers: massAddition (796) of the prop modules and plates, massBonusPercentage (1131) of
 * the Higgs Anchors (+100) and the Zero-Point Mass Entangler (-80), subsystemBonusMassAddition
 * (3328) of Proteus Defensive - Augmented Plating (-37.5 on plates).
 */
const catalog = StaticUniverseCatalog.load('/nonexistent');
const modifiers = catalog.massModifiers();

const ship = (name: string) => {
  const found = catalog.shipByName(name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};
const cold = (name: string, higgs = false) => jumpMass(ship(name), { massMode: 'cold', higgs }, modifiers);
const hot = (name: string, higgs = false) => jumpMass(ship(name), { massMode: 'hot', higgs }, modifiers);

describe('rolling masses against the SDE', () => {
  it('adds what the prop module of each size adds while it runs', () => {
    // 1MN AB / 5MN MWD, 10MN AB / 50MN MWD, 100MN AB / 500MN MWD, 10000MN AB / 50000MN MWD.
    expect(modifiers).toEqual({
      prop: { small: 500_000, medium: 5_000_000, large: 50_000_000, capital: 500_000_000 },
      higgsPercent: 100,
      entanglerPercent: -80,
    });
  });

  it.each([
    // name, ESI mass (kg), prop size, cold, hot
    ['Megathron', 641, 98_400_000, 'large', 148_400_000],
    ['Typhoon', 644, 100_600_000, 'large', 150_600_000],
    ['Bhaalgorn', 17920, 97_100_000, 'large', 147_100_000],
    ['Leshak', 47271, 78_000_000, 'large', 128_000_000],
    ['Nestor', 33472, 20_000_000, 'large', 70_000_000],
    ['Orca', 28606, 150_000_000, 'large', 200_000_000],
    ['Rorqual', 28352, 800_000_000, 'capital', 1_300_000_000],
    ['Phoenix', 19726, 1_270_000_000, 'capital', 1_770_000_000],
    ['Revelation', 19720, 1_290_000_000, 'capital', 1_790_000_000],
    ['Kikimora', 49710, 1_560_000, 'small', 2_060_000],
    ['Sabre', 22456, 1_285_000, 'small', 1_785_000],
    ['Heron', 605, 1_150_000, 'small', 1_650_000],
    ['Broadsword', 12013, 15_000_000, 'medium', 20_000_000],
    ['Onyx', 11995, 15_400_000, 'medium', 20_400_000],
    ['Tengu', 29984, 14_400_000, 'medium', 19_400_000],
    ['Loki', 29990, 13_800_000, 'medium', 18_800_000],
    ['Prowler', 12735, 11_200_000, 'medium', 16_200_000],
    ['Mastodon', 12747, 19_200_000, 'medium', 24_200_000],
  ] as const)('%s: %d kg cold, %s prop, hot %d', (name, id, mass, propSize, hotMass) => {
    expect(ship(name)).toMatchObject({ id, mass, propSize });
    expect(cold(name)).toBe(mass);
    expect(hot(name)).toBe(hotMass);
    // A Higgs Anchor doubles the ship, the running prop module with it (a post-percent modifier).
    expect(cold(name, true)).toBe(2 * mass);
    expect(hot(name, true)).toBe(2 * hotMass);
  });

  it('takes a heavy interdictor out light with its mass entangler on', () => {
    for (const [name, mass] of [
      ['Broadsword', 15_000_000],
      ['Onyx', 15_400_000],
      ['Devoter', 16_200_000],
      ['Phobos', 14_000_000],
    ] as const) {
      expect(jumpMass(ship(name), { massMode: 'cold', entangler: true }, modifiers), name).toBe(mass / 5);
    }
    // Nothing else may fit one.
    expect(jumpMass(ship('Megathron'), { massMode: 'cold', entangler: true }, modifiers)).toBe(98_400_000);
  });

  it('has no prop module for a freighter: hot is the hull', () => {
    expect(ship('Ark')).toMatchObject({ mass: 900_000_000, propSize: null });
    expect(hot('Ark')).toBe(900_000_000);
  });

  it('weighs a strategic cruiser by its hull: its subsystems put no mass on it', () => {
    // The report: "ship mass doesn't add up in the roll planner". A pasted Tengu came out at
    // 19 200 t cold, the hull plus each subsystem's own item mass (1 200 + 1 400 + 800 + 1 400 t).
    // No dogma effect adds a subsystem's mass to the ship; the game weighs the Tengu at 14 400 t.
    const tengu = fitMass(
      `[Tengu, Roller]
Damage Control II

50MN Microwarpdrive II

Medium Higgs Anchor I

Tengu Core - Augmented Graviton Reactor
Tengu Defensive - Covert Reconfiguration
Tengu Offensive - Accelerated Ejection Bay
Tengu Propulsion - Chassis Optimization`,
      catalog,
    );
    expect(tengu).toMatchObject({ cold: 2 * 14_400_000, hot: 2 * 19_400_000, higgs: true });
    expect(tengu?.counted).toEqual(['50MN Microwarpdrive II', 'Medium Higgs Anchor I']);
  });

  it('counts plates in full, and 37.5 % lighter on a Proteus with Augmented Plating', () => {
    const plated = (subsystem: string) =>
      fitMass(
        `[Proteus, Plated]
1600mm Steel Plates II
800mm Steel Plates II

50MN Microwarpdrive II

${subsystem}`,
        catalog,
      );
    const proteus = ship('Proteus').mass;
    const plates = 3_750_000 + 1_450_000;
    expect(plated('Proteus Defensive - Nanobot Injector')).toMatchObject({
      cold: proteus + plates,
      hot: proteus + plates + 5_000_000,
    });
    expect(plated('Proteus Defensive - Augmented Plating')).toMatchObject({
      cold: proteus + plates * 0.625,
      hot: proteus + plates * 0.625 + 5_000_000,
    });
  });
});
