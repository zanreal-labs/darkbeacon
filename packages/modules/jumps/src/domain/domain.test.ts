import { describe, expect, it } from 'vitest';
import { bridgeFuel, fatigueAfterJump, jumpFuel, jumpRange, waitForFatigueCap } from './formulas.js';
import { hullOfGroup } from './hulls.js';
import { JUMP_SKILL_TYPE_IDS, jumpSkillsFrom } from './pilot.js';
import { canJumpFrom, isCynoTarget, planJumpRoute, planJumpRoutes, type PlanOptions } from './planner.js';
import { FLAG_POCHVEN, FLAG_STATION, FLAG_ZARZAKH, JumpSpace, type JumpShipData } from './space.js';

// Ships as the SDE (build 3586130) has them.
const ARK: JumpShipData = {
  typeId: 28850,
  name: 'Ark',
  group: 902,
  rangeLy: 5,
  fuelPerLy: 8800,
  isotope: 'helium',
  fatigueMultiplier: 0.1,
  mass: 900_000_000,
  portalMassFactor: null,
};
const ARCHON: JumpShipData = {
  typeId: 23757,
  name: 'Archon',
  group: 547,
  rangeLy: 3.5,
  fuelPerLy: 3000,
  isotope: 'helium',
  fatigueMultiplier: 1,
  mass: 1_260_000_000,
  portalMassFactor: null,
};
const AVATAR: JumpShipData = {
  typeId: 11567,
  name: 'Avatar',
  group: 30,
  rangeLy: 3,
  fuelPerLy: 3000,
  isotope: 'helium',
  fatigueMultiplier: 1,
  mass: 2_400_000_000,
  portalMassFactor: 1e-9,
};
const REDEEMER: JumpShipData = {
  typeId: 22428,
  name: 'Redeemer',
  group: 898,
  rangeLy: 4,
  fuelPerLy: 700,
  isotope: 'helium',
  fatigueMultiplier: 0.25,
  mass: 112_700_000,
  portalMassFactor: 1.35e-7,
};

describe('formulas', () => {
  it('adds 20 % range per level of Jump Drive Calibration', () => {
    // "at the maximum of level five the range is doubled" (wiki.eveuniversity.org/Jump_drives)
    expect(jumpRange(5, 5)).toBe(10); // jump freighter
    expect(jumpRange(3, 5)).toBe(6); // titan, supercarrier
    expect(jumpRange(3.5, 5)).toBe(7); // carrier, dreadnought, force auxiliary
    expect(jumpRange(4, 5)).toBe(8); // black ops, lancer
    expect(jumpRange(3.75, 5)).toBe(7.5); // command carrier
    expect(jumpRange(5, 4)).toBe(9);
    expect(jumpRange(5, 0)).toBe(5);
  });

  it('takes 10 % fuel per level of Jump Fuel Conservation and, for jump freighters, Jump Freighters', () => {
    // "you use half the fuel at the maximum level of five"
    expect(jumpFuel(3000, 7, { jfc: 5, jf: 5 }, false)).toBe(10_500);
    expect(jumpFuel(3000, 7, { jfc: 0, jf: 5 }, false)).toBe(21_000);
    expect(jumpFuel(8800, 10, { jfc: 5, jf: 5 }, true)).toBe(22_000);
    expect(jumpFuel(8800, 10, { jfc: 4, jf: 4 }, true)).toBe(31_680);
    // Rounded up to whole isotopes, without float noise.
    expect(jumpFuel(700, 1.234, { jfc: 5, jf: 0 }, false)).toBe(432);
    expect(jumpFuel(8800, 1, { jfc: 4, jf: 0 }, false)).toBe(5280);
  });

  it('costs bridge fuel by mass, portal factor, base fuel, distance and Jump Fuel Conservation', () => {
    // A 100 000 t fleet bridged 5 ly by a titan with JFC V: 1e8 kg * 1e-9 * 3000 * 5 * 0.5.
    expect(bridgeFuel(1e8, 1e-9, 3000, 5, 5)).toBe(750);
    expect(bridgeFuel(1.2e6, 1.35e-7, 700, 8, 0)).toBe(908);
  });

  it('follows the worked carrier example of five 5 ly jumps', () => {
    // wiki.eveuniversity.org/Jump_fatigue: 6 min / 60 min, then 6 min / 5 h, then 30 min / 5 h.
    const first = fatigueAfterJump(0, 5);
    expect(first).toEqual({ activation: 6, fatigue: 60 });
    const second = fatigueAfterJump(first.fatigue - first.activation, 5);
    expect(second).toEqual({ activation: 6, fatigue: 300 });
    const third = fatigueAfterJump(second.fatigue - second.activation, 5);
    expect(third.activation).toBeCloseTo(29.4, 5);
    expect(third.fatigue).toBe(300);
    expect(fatigueAfterJump(300, 6)).toEqual({ activation: 30, fatigue: 300 });
  });

  it('gives jump freighters a tenth of the distance', () => {
    // 10 ly at 90 % reduction counts as 1 ly: at least 10 x (1 + 1) minutes.
    expect(fatigueAfterJump(0, 10 * 0.1)).toEqual({ activation: 2, fatigue: 20 });
    expect(fatigueAfterJump(18, 1)).toEqual({ activation: 2, fatigue: 36 });
  });

  it('knows how long to wait to stay under a fatigue cap', () => {
    expect(waitForFatigueCap(0, 5, 60)).toBe(0);
    expect(waitForFatigueCap(54, 5, 60)).toBe(44);
    expect(waitForFatigueCap(0, 5, 59)).toBeNull();
  });
});

describe('hulls', () => {
  it('maps SDE ship groups to hulls', () => {
    expect(hullOfGroup(902)).toBe('jump_freighter');
    expect(hullOfGroup(30)).toBe('titan');
    expect(hullOfGroup(4594)).toBe('lancer');
    expect(hullOfGroup(5120)).toBe('command_carrier');
    expect(hullOfGroup(513)).toBeNull(); // freighters have no jump drive
  });
});

/** A hand-built space: systems on the x axis at the given light years. */
function line(
  systems: Array<{ x: number; security?: number; flags?: number; region?: number; y?: number }>,
  gates: Array<[number, number]> = [],
): JumpSpace {
  return new JumpSpace({
    source: 'test',
    regions: [
      { id: 10000001, name: 'One' },
      { id: 10000002, name: 'Two' },
    ],
    systems: {
      id: systems.map((_, i) => 30000001 + i),
      name: systems.map((_, i) => `S${i}`),
      region: systems.map((s) => s.region ?? 0),
      security: systems.map((s) => s.security ?? -0.5),
      x: systems.map((s) => s.x),
      y: systems.map((s) => s.y ?? 0),
      z: systems.map(() => 0),
      flags: systems.map((s) => s.flags ?? 0),
    },
    gates: gates.flat(),
    ships: [ARK, ARCHON, AVATAR, REDEEMER],
  });
}

function plan(
  space: JumpSpace,
  ship: JumpShipData,
  origin: number,
  destination: number,
  extra: Partial<PlanOptions> = {},
) {
  return planJumpRoute(space, {
    ship: space.ship(ship.typeId)!,
    origin,
    destination,
    skills: { jdc: 5, jfc: 5, jf: 5 },
    ...extra,
  });
}

const path = (outcome: ReturnType<typeof plan>) =>
  outcome.ok ? [outcome.route.legs[0]!.from, ...outcome.route.legs.map((l) => l.to)] : null;

describe('restrictions', () => {
  const space = line([
    { x: 0 },
    { x: 1, security: 0.5 },
    { x: 2, security: 0.449 },
    { x: 3, flags: FLAG_POCHVEN },
    { x: 4, flags: FLAG_ZARZAKH, security: -1 },
  ]);

  it('lights cynos only outside high-sec, Pochven and Zarzakh', () => {
    expect(isCynoTarget(space, 0)).toBe(true);
    expect(isCynoTarget(space, 1)).toBe(false); // 0.5
    expect(isCynoTarget(space, 2)).toBe(true); // 0.449 shows as 0.4
    expect(isCynoTarget(space, 3)).toBe(false);
    expect(isCynoTarget(space, 4)).toBe(false);
  });

  it('lets jump drives start anywhere but Zarzakh', () => {
    expect(canJumpFrom(space, 3)).toBe(true);
    expect(canJumpFrom(space, 4)).toBe(false);
  });

  it('keeps capitals out of high-sec and Zarzakh, and lets jump freighters leave high-sec', () => {
    expect(plan(space, ARCHON, 1, 0)).toMatchObject({ ok: false, problem: 'origin_not_allowed' });
    expect(plan(space, ARCHON, 0, 1)).toMatchObject({ ok: false, problem: 'destination_not_allowed' });
    expect(plan(space, ARCHON, 0, 4)).toMatchObject({ ok: false, problem: 'destination_not_allowed' });
    expect(path(plan(space, ARK, 1, 0))).toEqual([1, 0]);
    // Out of Pochven, but never into it.
    expect(path(plan(space, ARCHON, 3, 0))).toEqual([3, 0]);
    expect(plan(space, ARCHON, 0, 3, { gates: 'never' })).toMatchObject({ ok: false, problem: 'no_route' });
  });

  it('refuses a trip to the same system', () => {
    expect(plan(space, ARK, 0, 0)).toMatchObject({ ok: false, problem: 'same_system' });
  });
});

describe('planJumpRoute', () => {
  // Every 4 ly a system: an Archon (7 ly) makes one hop at a time, an Ark (10 ly) two.
  const chain = line([{ x: 0 }, { x: 4 }, { x: 8 }, { x: 12 }, { x: 16 }, { x: 20 }]);

  it('takes the fewest jumps within range', () => {
    expect(path(plan(chain, ARCHON, 0, 5))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(path(plan(chain, ARK, 0, 4))).toEqual([0, 2, 4]);
    expect(plan(chain, ARCHON, 0, 5, { skills: { jdc: 0, jfc: 5, jf: 5 } })).toMatchObject({
      ok: false,
      problem: 'no_route',
    });
  });

  it('adds up fuel and fatigue per leg', () => {
    const outcome = plan(chain, ARCHON, 0, 2);
    if (!outcome.ok) throw new Error(outcome.message);
    const [first, second] = outcome.route.legs;
    expect(first).toMatchObject({
      kind: 'jump',
      ly: 4,
      fuel: 6000,
      waitMinutes: 0,
      activationMinutes: 5,
      fatigueMinutes: 50,
    });
    // Waits out the 5 minute timer: 45 minutes of fatigue left, times (1 + 4).
    expect(second).toMatchObject({ waitMinutes: 5, activationMinutes: 5, fatigueMinutes: 225 });
    expect(outcome.route).toMatchObject({
      jumps: 2,
      fuel: 12_000,
      ly: 8,
      waitMinutes: 5,
      fatigueMinutes: 225,
    });
  });

  it('waits between jumps to keep fatigue under a cap', () => {
    const outcome = plan(chain, ARCHON, 0, 2, { maxFatigue: 60 });
    if (!outcome.ok) throw new Error(outcome.message);
    const second = outcome.route.legs[1]!;
    // 50 minutes after the first jump; at most 60 / (1 + 4) = 12 may be left: wait 38.
    expect(second.waitMinutes).toBeCloseTo(38, 6);
    expect(second.fatigueMinutes).toBeCloseTo(60, 6);
    const tooTight = plan(chain, ARCHON, 0, 1, { maxFatigue: 40 });
    expect(tooTight.ok && tooTight.route.notes).toHaveLength(1);
  });

  it('prefers systems with a station when asked, at the cost of fuel', () => {
    const space = line([{ x: 0 }, { x: 5 }, { x: 4, y: 3, flags: FLAG_STATION }, { x: 9 }]);
    expect(path(plan(space, ARCHON, 0, 3))).toEqual([0, 1, 3]);
    expect(path(plan(space, ARCHON, 0, 3, { preferStations: true }))).toEqual([0, 2, 3]);
  });

  describe('landing at Upwell structures', () => {
    // Two ways of two jumps: over S1 (an NPC station, 9 ly) or over S2 (no station, 10.8 ly).
    const space = line([{ x: 0 }, { x: 5, flags: FLAG_STATION }, { x: 4, y: 3 }, { x: 9 }]);
    const keepstarIn2 = new Set([2]);

    it('lands where the chosen structures are, at the cost of fuel', () => {
      expect(path(plan(space, ARCHON, 0, 3))).toEqual([0, 1, 3]);
      expect(path(plan(space, ARCHON, 0, 3, { docks: keepstarIn2 }))).toEqual([0, 2, 3]);
    });

    it('does not count an NPC station unless stations are asked for too', () => {
      // Keepstars only: S1's station is no dock, S2's Keepstar is.
      const keepstars = plan(space, ARCHON, 0, 3, { preferStations: false, docks: keepstarIn2 });
      expect(path(keepstars)).toEqual([0, 2, 3]);
      // Stations and Keepstars: both are docks, the shorter way wins.
      const both = plan(space, ARCHON, 0, 3, { preferStations: true, docks: keepstarIn2 });
      expect(path(both)).toEqual([0, 1, 3]);
    });

    it('says where each leg lands and counts the stops without a dock', () => {
      const asked = plan(space, ARCHON, 0, 3, { docks: keepstarIn2 });
      if (!asked.ok) throw new Error(asked.message);
      expect(asked.route.legs.map((l) => l.dock)).toEqual([true, false]);
      expect(asked.route.misses).toBe(0);
      const anywhere = plan(space, ARCHON, 0, 3);
      expect(anywhere.ok && anywhere.route.legs.map((l) => l.dock)).toEqual([null, null]);
      expect(anywhere.ok && anywhere.route.misses).toBe(0);
    });

    it('stays a preference: a route without a dock on the way is still found', () => {
      // The only dock is out of reach, so the route lands without one and says so.
      const far = line([{ x: 0 }, { x: 5 }, { x: 9 }, { x: 40 }]);
      const outcome = plan(far, ARCHON, 0, 2, { preferStations: false, docks: new Set([3]) });
      if (!outcome.ok) throw new Error(outcome.message);
      expect(path(outcome)).toEqual([0, 1, 2]);
      expect(outcome.route.legs.map((l) => l.dock)).toEqual([false, false]);
      expect(outcome.route.misses).toBe(1);
    });

    it('never takes more jumps to land at a dock', () => {
      // A direct jump beats two jumps over the Keepstar of S1.
      const short = line([{ x: 0 }, { x: 3, y: 3 }, { x: 6 }]);
      expect(path(plan(short, ARCHON, 0, 2, { docks: new Set([1]) }))).toEqual([0, 2]);
    });
  });

  describe('a landing filter', () => {
    // As above: over S1 (9 ly) or over S2 (10.8 ly); S3 is the destination.
    const space = line([{ x: 0 }, { x: 5 }, { x: 4, y: 3 }, { x: 9 }]);

    it('lands only in the filtered systems, even at more fuel', () => {
      expect(path(plan(space, ARCHON, 0, 3))).toEqual([0, 1, 3]);
      expect(path(plan(space, ARCHON, 0, 3, { landOnly: new Set([2]) }))).toEqual([0, 2, 3]);
    });

    it("always reaches the trip's own points, and finds no route when none of its systems helps", () => {
      // The destination is not in the filter: it is reached all the same.
      expect(path(plan(space, ARCHON, 0, 3, { landOnly: new Set([1]) }))).toEqual([0, 1, 3]);
      const none = plan(space, ARCHON, 0, 3, { landOnly: new Set() });
      expect(none.ok).toBe(false);
    });
  });

  it('stays out of avoided systems and regions', () => {
    const space = line([{ x: 0 }, { x: 5 }, { x: 4, y: 3, region: 1 }, { x: 9 }]);
    expect(path(plan(space, ARCHON, 0, 3, { avoidSystems: new Set([1]) }))).toEqual([0, 2, 3]);
    expect(
      path(plan(space, ARCHON, 0, 3, { avoidRegions: new Set([10000002]), avoidSystems: new Set([1]) })),
    ).toBeNull();
  });

  it('finishes over stargates into high-sec for jump freighters', () => {
    const space = line(
      [{ x: 0 }, { x: 9 }, { x: 10, security: 0.9 }, { x: 11, security: 0.8 }],
      [
        [1, 2],
        [2, 3],
      ],
    );
    const outcome = plan(space, ARK, 0, 3);
    expect(outcome.ok && outcome.route.legs.map((l) => l.kind)).toEqual(['jump', 'gate', 'gate']);
    expect(plan(space, ARK, 0, 3, { gates: 'never' })).toMatchObject({ ok: false, problem: 'no_route' });
    expect(plan(space, ARK, 0, 3, { outlaw: true })).toMatchObject({
      ok: false,
      problem: 'destination_not_allowed',
    });
  });

  it('never gates where a cyno can be lit', () => {
    // S1 to S2 is a gate or a jump: the same number of legs, one jump fewer over the gate.
    const space = line([{ x: 0 }, { x: 9 }, { x: 18 }], [[1, 2]]);
    const outcome = plan(space, ARK, 0, 2);
    expect(outcome.ok && outcome.route.legs.map((l) => l.kind)).toEqual(['jump', 'jump']);
    // Unless the pilot lets a gate save a jump.
    const shortcut = plan(space, ARK, 0, 2, { gates: 'shortcut' });
    expect(shortcut.ok && shortcut.route.legs.map((l) => l.kind)).toEqual(['jump', 'gate']);
  });

  it('lets up to three gates, never more, save a jump', () => {
    // An Ark (10 ly) reaches only S1 (9 ly); the destination is one more 9 ly jump, or gates on.
    const far = line(
      [{ x: 0 }, { x: 9 }, { x: 11 }, { x: 13 }, { x: 15 }, { x: 18 }],
      [
        [1, 2],
        [2, 3],
        [3, 4],
        [4, 5],
      ],
    );
    // Four gates do not save the jump; three free gates after a 2 ly second jump save isotopes.
    expect(plan(far, ARK, 0, 5, { gates: 'shortcut' })).toMatchObject({
      ok: true,
      route: { jumps: 2, gates: 3, ly: 11 },
    });
    const near = line(
      [{ x: 0 }, { x: 9 }, { x: 11 }, { x: 13 }, { x: 15 }],
      [
        [1, 2],
        [2, 3],
        [3, 4],
      ],
    );
    expect(plan(near, ARK, 0, 4, { gates: 'shortcut' })).toMatchObject({
      ok: true,
      route: { jumps: 1, gates: 3 },
    });
  });

  it('never trades a few gates for many jumps with more Jump Drive Calibration', () => {
    // Stepping stones every 3.5 ly: an Archon makes 6 jumps at IV (6.3 ly), 3 at V (7 ly). Or one
    // jump to S1 and three gates through systems far off. Counting a gate as a jump, V took the
    // three jumps (more fuel and fatigue) while IV took the gates.
    const stones = Array.from({ length: 7 }, (_, k) => ({ x: 3.5 * k }));
    const off = Array.from({ length: 2 }, (_, k) => ({ x: 5 * k, y: 100 }));
    const space = line(
      [...stones, ...off],
      [
        [1, 7],
        [7, 8],
        [8, 6],
      ],
    );
    const at = (jdc: number) =>
      plan(space, ARCHON, 0, 6, { gates: 'shortcut', skills: { jdc, jfc: 5, jf: 0 } });
    expect(at(4)).toMatchObject({ ok: true, route: { jumps: 1, gates: 3 } });
    expect(at(5)).toMatchObject({ ok: true, route: { jumps: 1, gates: 3 } });
  });

  it('never routes outlaws through high-sec on the way', () => {
    // Black ops without Jump Drive Calibration (4 ly) reach S1, then gate around S2 (high-sec).
    const space = line(
      [{ x: 0 }, { x: 4 }, { x: 8, security: 0.9 }, { x: 12 }, { x: 8, y: 6 }],
      [
        [1, 2],
        [2, 3],
        [1, 4],
        [4, 3],
      ],
    );
    const slow = { skills: { jdc: 0, jfc: 5, jf: 5 } };
    expect(path(plan(space, REDEEMER, 0, 3, { ...slow, outlaw: true }))).toEqual([0, 1, 4, 3]);
    const anyway = plan(space, REDEEMER, 0, 3, slow);
    expect(anyway.ok && anyway.route).toMatchObject({ jumps: 1, gates: 2 });
  });

  it('uses Ansiblex bridges where the hull may', () => {
    const space = line([{ x: 0 }, { x: 4 }, { x: 8.5 }, { x: 12.5 }]);
    const ansiblex = [[1, 2] as const];
    const slow = { skills: { jdc: 0, jfc: 5, jf: 5 } };
    expect(plan(space, ARK, 0, 3, slow)).toMatchObject({ ok: true, route: { jumps: 3 } });
    const jf = plan(space, ARK, 0, 3, { ...slow, ansiblex });
    expect(jf.ok && jf.route.legs.map((l) => l.kind)).toEqual(['jump', 'ansiblex', 'jump']);
    const carrier = plan(space, ARCHON, 0, 3, { ansiblex });
    expect(carrier.ok && carrier.route.ansiblex).toBe(0);
    expect(carrier.ignoredAnsiblex[0]?.why).toMatch(/cannot use Ansiblex/);
    const far = plan(space, ARK, 0, 3, { ansiblex: [[0, 2]] });
    expect(far.ignoredAnsiblex[0]?.why).toMatch(/more than 5 ly/);
  });

  it('prices titan and black ops bridges per leg', () => {
    const outcome = plan(chain, AVATAR, 0, 1, { bridgeMassKg: 1e8 });
    expect(outcome.ok && outcome.route.legs[0]!.bridgeFuel).toBe(600); // 1e8 * 1e-9 * 3000 * 4 * 0.5
    const none = plan(chain, ARCHON, 0, 1, { bridgeMassKg: 1e8 });
    expect(none.ok && none.route.bridgeFuel).toBeNull();
  });
});

describe('stops', () => {
  // Every 4 ly a system: an Archon (7 ly) makes one hop at a time.
  const chain = line([{ x: 0 }, { x: 4 }, { x: 8 }, { x: 12 }, { x: 0, y: 4 }]);

  it('goes through the stops in order and marks where each part ends', () => {
    const outcome = plan(chain, ARCHON, 0, 2, { via: [4] });
    if (!outcome.ok) throw new Error(outcome.message);
    // S4 is 4 ly off the start; from there S1 (5.7 ly), then S2.
    expect(path(outcome)).toEqual([0, 4, 1, 2]);
    expect(outcome.route.legs.map((l) => l.stop)).toEqual([true, false, false]);
  });

  it('comes back to the start on a round trip, fatigue carried over', () => {
    const outcome = plan(chain, ARCHON, 0, 1, { roundTrip: true });
    if (!outcome.ok) throw new Error(outcome.message);
    expect(path(outcome)).toEqual([0, 1, 0]);
    expect(outcome.route.legs.map((l) => l.stop)).toEqual([true, false]);
    // The way back starts with the fatigue of the way out: 50 minutes, less the 5 minute timer.
    expect(outcome.route.legs[1]).toMatchObject({ waitMinutes: 5, fatigueMinutes: 225 });
  });

  it('refuses a stop twice in a row, and names a stop no route reaches', () => {
    expect(plan(chain, ARCHON, 0, 2, { via: [2] })).toMatchObject({ ok: false, problem: 'same_system' });
    const far = line([{ x: 0 }, { x: 4 }, { x: 40 }]);
    const outcome = plan(far, ARCHON, 0, 1, { via: [2] });
    expect(outcome).toMatchObject({ ok: false, problem: 'no_route' });
    expect(!outcome.ok && outcome.message).toMatch(/^S0 to S2: /);
  });

  it('keeps capitals out of a high-sec stop', () => {
    const space = line([{ x: 0 }, { x: 4, security: 0.9 }, { x: 8 }]);
    expect(plan(space, ARCHON, 0, 2, { via: [1] })).toMatchObject({
      ok: false,
      problem: 'destination_not_allowed',
    });
  });
});

describe('planJumpRoutes', () => {
  // Two long jumps over S1 (6.95 ly each), or three short ones over S2 and S3 (4 ly each).
  const space = line([{ x: 0 }, { x: 6, y: 3.5 }, { x: 4 }, { x: 8 }, { x: 12 }]);
  const routes = (extra: Partial<PlanOptions> = {}) =>
    planJumpRoutes(space, {
      ship: space.ship(ARCHON.typeId)!,
      origin: 0,
      destination: 4,
      skills: { jdc: 5, jfc: 5, jf: 5 },
      ...extra,
    });

  it('recommends the fewest jumps and offers the least fuel as an alternative', () => {
    const outcome = routes();
    if (!outcome.ok) throw new Error(outcome.message);
    // Both end at the 5 hour fatigue cap, so neither is named for fatigue.
    expect(outcome.route).toMatchObject({ jumps: 2, best: ['jumps', 'wait'] });
    expect(outcome.alternatives).toHaveLength(1);
    expect(outcome.alternatives[0]).toMatchObject({ jumps: 3, ly: 12, best: ['fuel'] });
  });

  it('offers nothing else when one route is best at everything', () => {
    const outcome = planJumpRoutes(line([{ x: 0 }, { x: 4 }, { x: 8 }]), {
      ship: space.ship(ARCHON.typeId)!,
      origin: 0,
      destination: 2,
      skills: { jdc: 5, jfc: 5, jf: 5 },
    });
    expect(outcome.ok && outcome.alternatives).toEqual([]);
    expect(outcome.ok && outcome.route.best).toEqual([]);
  });

  it('fails as the single plan does', () => {
    expect(routes({ destination: 0 })).toMatchObject({ ok: false, problem: 'same_system' });
  });

  it('recommends the fewest jumps among the routes left', () => {
    const outcome = routes({ preferStations: true });
    if (!outcome.ok) throw new Error(outcome.message);
    expect(outcome.route.jumps).toBe(
      Math.min(outcome.route.jumps, ...outcome.alternatives.map((r) => r.jumps)),
    );
  });

  it('recommends landing at a dock and offers the shorter way as the least fuel', () => {
    // Over the station S2 is as many jumps but longer: more fuel and more fatigue than over S1.
    const stations = line([{ x: 0 }, { x: 5 }, { x: 4, y: 3, flags: FLAG_STATION }, { x: 9 }]);
    const plan = (extra: Partial<PlanOptions>) =>
      planJumpRoutes(stations, {
        ship: stations.ship(ARCHON.typeId)!,
        origin: 0,
        destination: 3,
        skills: { jdc: 5, jfc: 5, jf: 5 },
        ...extra,
      });
    for (const asked of [{ preferStations: true }, { preferStations: false, docks: new Set([2]) }]) {
      const outcome = plan(asked);
      if (!outcome.ok) throw new Error(outcome.message);
      expect(outcome.route.legs.map((l) => l.to)).toEqual([2, 3]);
      expect(outcome.route.misses).toBe(0);
      expect(outcome.alternatives.map((r) => r.legs.map((l) => l.to))).toEqual([[1, 3]]);
      expect(outcome.alternatives[0]).toMatchObject({ misses: 1, best: ['fuel', 'fatigue'] });
    }
    // Landing anywhere, the longer way is beaten everywhere and never offered.
    const anywhere = plan({ preferStations: false });
    expect(anywhere.ok && anywhere.route.legs.map((l) => l.to)).toEqual([1, 3]);
    expect(anywhere.ok && anywhere.alternatives).toEqual([]);
  });
});

describe('jump skills from ESI', () => {
  it('reads the three skills by type id, untrained as 0 and levels kept within 0-5', () => {
    expect(JUMP_SKILL_TYPE_IDS).toEqual({ jdc: 21611, jfc: 21610, jf: 29029 });
    expect(jumpSkillsFrom(new Map())).toEqual({ jdc: 0, jfc: 0, jf: 0 });
    expect(
      jumpSkillsFrom(
        new Map([
          [21611, 5],
          [21610, 4],
          [29029, 9],
          [3300, 5],
        ]),
      ),
    ).toEqual({ jdc: 5, jfc: 4, jf: 5 });
  });
});
