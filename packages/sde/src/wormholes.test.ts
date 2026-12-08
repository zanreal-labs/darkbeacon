import { describe, expect, it } from 'vitest';
import { loadUniverseData, loadWormholeData } from './index.js';
import {
  buildWormholes,
  formatWormholes,
  parseCsv,
  parseStaticsCsv,
  MASS_ATTRIBUTES as M,
  WORMHOLE_ATTRIBUTES as A,
  type WormholeInput,
} from './wormholes.js';

const input: WormholeInput = {
  meta: { buildNumber: 7, releaseDate: '2026-10-07T11:10:05Z' },
  groups: [
    { _key: 988, categoryID: 2, name: { en: 'Wormhole' } },
    { _key: 25, categoryID: 6, name: { en: 'Frigate' } },
    { _key: 420, categoryID: 6, name: { en: 'Destroyer' } },
    ...[26, 419, 28, 27, 941, 513, 485].map((g) => ({ _key: g, categoryID: 6, name: { en: `G${g}` } })),
    { _key: 894, categoryID: 6, name: { en: 'Heavy Interdiction Cruiser' } },
    { _key: 46, categoryID: 7, name: { en: 'Propulsion Module' } },
    { _key: 1308, categoryID: 7, name: { en: 'Rig Anchor' } },
    { _key: 2008, categoryID: 7, name: { en: 'Mass Entanglers' } },
    { _key: 329, categoryID: 7, name: { en: 'Armor Plate' } },
    { _key: 954, categoryID: 32, name: { en: 'Defensive Systems' } },
    { _key: 958, categoryID: 32, name: { en: 'Core Systems' } },
  ],
  types: [
    { _key: 30695, groupID: 988, name: { en: 'Wormhole D845' } },
    { _key: 30831, groupID: 988, name: { en: 'Wormhole K162' } },
    { _key: 32894, groupID: 988, name: { en: 'QA Wormhole A' } },
    { _key: 30667, groupID: 988, name: { en: 'Wormhole J244' } },
    { _key: 73748, groupID: 988, name: { en: 'Wormhole J244' } },
    { _key: 587, groupID: 25, name: { en: 'Rifter' }, mass: 1_067_000, published: true },
    { _key: 16236, groupID: 420, name: { en: 'Coercer' }, mass: 1_650_000, published: true },
    { _key: 99999, groupID: 25, name: { en: 'Unreleased' }, mass: 9_000_000, published: false },
    ...[26, 419, 28, 27, 941, 513, 485].map((g) => ({
      _key: 100 + g,
      groupID: g,
      name: { en: `Ship ${g}` },
      mass: g * 1_000_000,
      published: true,
    })),
    { _key: 11995, groupID: 894, name: { en: 'Onyx' }, mass: 15_400_000, published: true },
    { _key: 641, groupID: 27, name: { en: 'Megathron' }, mass: 98_400_000, published: true },
    { _key: 20185, groupID: 513, name: { en: 'Charon' }, mass: 960_000_000, published: true },
    ...(
      [
        [439, '1MN Afterburner I', 500_000],
        [440, '5MN Microwarpdrive II', 500_000],
        [12056, '10MN Afterburner I', 5_000_000],
        [12054, '500MN Microwarpdrive I', 50_000_000],
        [12066, '100MN Afterburner I', 50_000_000],
        [41236, '50000MN Microwarpdrive I', 500_000_000],
        [47745, '500MN Abyssal Microwarpdrive', null],
      ] as const
    ).map(([key, name]) => ({ _key: key, groupID: 46, name: { en: name }, published: true })),
    { _key: 34306, groupID: 1308, name: { en: 'Large Higgs Anchor I' }, published: true },
    { _key: 34266, groupID: 1308, name: { en: 'Small Higgs Anchor I' }, published: true },
    { _key: 49099, groupID: 2008, name: { en: 'Zero-Point Mass Entangler' }, published: true },
    { _key: 20353, groupID: 329, name: { en: '1600mm Steel Plates II' }, published: true },
    {
      _key: 45626,
      groupID: 958,
      name: { en: 'Tengu Core - Augmented Graviton Reactor' },
      mass: 1_200_000,
      published: true,
    },
    {
      _key: 45593,
      groupID: 954,
      name: { en: 'Proteus Defensive - Augmented Plating' },
      mass: 1_400_000,
      published: true,
    },
    { _key: 30575, groupID: 995, name: { en: 'Black Hole' } },
    { _key: 30845, groupID: 920, name: { en: 'Class 1 Black Hole Effects' } },
    { _key: 30849, groupID: 920, name: { en: 'Class 1 Wolf Rayet Effects' } },
  ],
  typeDogma: [
    {
      _key: 30695,
      dogmaAttributes: [
        { attributeID: A.targetSystemClass, value: 7 },
        { attributeID: A.maxStableTime, value: 1440 },
        { attributeID: A.maxStableMass, value: 5_000_000_000 },
        { attributeID: A.massRegeneration, value: 0 },
        { attributeID: A.maxJumpMass, value: 375_000_000 },
        { attributeID: A.targetDistribution, value: 302 },
      ],
    },
    { _key: 30667, dogmaAttributes: [{ attributeID: A.targetSystemClass, value: 8 }] },
    ...(
      [
        [439, 500_000],
        [440, 500_000],
        [12056, 5_000_000],
        [12054, 50_000_000],
        [12066, 50_000_000],
        [41236, 500_000_000],
      ] as const
    ).map(([key, value]) => ({ _key: key, dogmaAttributes: [{ attributeID: M.massAddition, value }] })),
    { _key: 34306, dogmaAttributes: [{ attributeID: M.massBonusPercentage, value: 100 }] },
    { _key: 20353, dogmaAttributes: [{ attributeID: M.massAddition, value: 3_750_000 }] },
    { _key: 45593, dogmaAttributes: [{ attributeID: M.subsystemBonusMassAddition, value: -37.5 }] },
    { _key: 34266, dogmaAttributes: [{ attributeID: M.massBonusPercentage, value: 100 }] },
    {
      _key: 49099,
      dogmaAttributes: [
        { attributeID: M.massBonusPercentage, value: -80 },
        { attributeID: 1298, value: 894 },
        { attributeID: 1302, value: 89607 },
      ],
    },
    {
      _key: 11995,
      dogmaAttributes: [
        { attributeID: M.medSlots, value: 6 },
        { attributeID: M.rigSlots, value: 2 },
        { attributeID: M.rigSize, value: 2 },
      ],
    },
    {
      _key: 641,
      dogmaAttributes: [
        { attributeID: M.medSlots, value: 4 },
        { attributeID: M.rigSlots, value: 3 },
        { attributeID: M.rigSize, value: 3 },
      ],
    },
    { _key: 20185, dogmaAttributes: [{ attributeID: M.rigSize, value: 4 }] },
  ],
  secondarySuns: [
    { solarSystemID: 31000001, typeID: 30575, effectBeaconTypeID: 30845 },
    // The beacon decides, not the look of the sun.
    { solarSystemID: 31000002, typeID: 30575, effectBeaconTypeID: 30849 },
  ],
  statics: [
    { solarSystemId: 31000001, statics: ['D845'] },
    { solarSystemId: 31000003, statics: [] },
  ],
  staticsSource: 'test table',
};

describe('buildWormholes', () => {
  const data = buildWormholes(input);

  it('reads wormhole types and their attributes from the SDE', () => {
    expect(data.source).toBe('SDE build 7 (2026-10-07); statics: test table');
    expect(data.types?.map((t) => t.code)).toEqual(['D845', 'J244', 'K162']);
    expect(data.types?.[0]).toEqual({
      code: 'D845',
      typeId: 30695,
      targetClass: 7,
      maxStableTimeMinutes: 1440,
      maxStableMass: 5_000_000_000,
      maxJumpMass: 375_000_000,
      massRegeneration: 0,
      targetDistribution: 302,
    });
    // The first variant of a code wins; K162 has no attributes.
    expect(data.types?.[1]).toMatchObject({ typeId: 30667, targetClass: 8, maxJumpMass: null });
    expect(data.types?.[2]).toMatchObject({ typeId: 30831, targetClass: null });
  });

  it('measures hull classes by their heaviest published ship and keeps every ship mass', () => {
    expect(data.hullClasses?.find((h) => h.id === 'frigate')).toEqual({
      id: 'frigate',
      minMass: 1_067_000,
      maxMass: 1_067_000,
    });
    expect(data.hullClasses?.find((h) => h.id === 'destroyer')?.maxMass).toBe(1_650_000);
    expect(data.shipMasses).toMatchObject({ 587: 1_067_000, 99999: 9_000_000 });
  });

  it('reads published ships with their prop size, rigs and whether the mass entangler fits', () => {
    expect(data.ships?.find((s) => s.name === 'Megathron')).toEqual({
      id: 641,
      name: 'Megathron',
      group: 'G27',
      hull: 'battleship',
      propSize: 'large',
      rigs: true,
      entangler: false,
    });
    expect(data.ships?.find((s) => s.name === 'Onyx')).toMatchObject({ propSize: 'medium', entangler: true });
    // A freighter has no mid slots: no prop module, no rigs.
    expect(data.ships?.find((s) => s.name === 'Charon')).toMatchObject({ propSize: null, rigs: false });
    expect(data.ships?.some((s) => s.name === 'Unreleased')).toBe(false);
  });

  it('reads what prop modules, Higgs Anchors and the mass entangler do to mass', () => {
    expect(data.massModifiers).toEqual({
      prop: { small: 500_000, medium: 5_000_000, large: 50_000_000, capital: 500_000_000 },
      higgsPercent: 100,
      entanglerPercent: -80,
    });
  });

  it('lists the items that change a fitted ship’s mass, by name', () => {
    expect(data.fitItems).toContainEqual({ name: '500MN Microwarpdrive I', add: 50_000_000, prop: true });
    expect(data.fitItems).toContainEqual({ name: 'Large Higgs Anchor I', percent: 100 });
    expect(data.fitItems).toContainEqual({ name: 'Zero-Point Mass Entangler', percent: -80 });
    expect(data.fitItems?.some((i) => i.name.includes('Abyssal'))).toBe(false);
    expect(data.fitItems).toContainEqual({ name: '1600mm Steel Plates II', add: 3_750_000, plate: true });
  });

  it('puts no subsystem mass on the ship; one changes what plates add', () => {
    // A subsystem's own `mass` is the item's: no dogma effect adds it to the strategic cruiser.
    expect(data.fitItems?.some((i) => i.name.startsWith('Tengu Core'))).toBe(false);
    expect(data.fitItems).toContainEqual({ name: 'Proteus Defensive - Augmented Plating', plates: -37.5 });
  });

  it('refuses prop modules of one size that add different masses', () => {
    const broken: WormholeInput = {
      ...input,
      typeDogma: input.typeDogma.map((d) =>
        d._key === 440 ? { _key: 440, dogmaAttributes: [{ attributeID: M.massAddition, value: 1 }] } : d,
      ),
    };
    expect(() => buildWormholes(broken)).toThrow(/small propulsion modules add different masses/);
  });

  it('takes statics from the table and effects from the effect beacons', () => {
    expect(data.systems).toEqual({
      31000001: { statics: ['D845'], effect: 'blackHole' },
      31000002: { statics: [], effect: 'wolfRayet' },
      31000003: { statics: [], effect: null },
    });
  });

  it('formats one entry per line and reads back the same', () => {
    const text = formatWormholes(data);
    expect(text.split('\n').filter((l) => l.startsWith('    {"code"'))).toHaveLength(3);
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(data)));
  });
});

describe('statics table', () => {
  it('parses quoted CSV fields', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n\n1,2')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['1', '2'],
    ]);
  });

  it('keeps wormhole space and valid codes only', () => {
    const csv = [
      'name,id,class,effect,statics',
      'J055520,31000001,14,Red Giant,"Z647, d382, junk"',
      'Thera,31000005,12,,"Q063, V898, E587"',
      'AD001,34000001,19,,',
      'Jita,30000142,7,,',
    ].join('\n');
    expect(parseStaticsCsv(csv)).toEqual([
      { solarSystemId: 31000001, statics: ['Z647', 'D382'] },
      { solarSystemId: 31000005, statics: ['Q063', 'V898', 'E587'] },
    ]);
  });
});

describe('committed wormhole dataset', () => {
  const universe = loadUniverseData();
  const wormholes = loadWormholeData();
  const types = new Map((wormholes.types ?? []).map((t) => [t.code, t]));

  it('has statics or an entry for every wormhole system, C13, Thera and Drifter systems included', () => {
    const jSpace = universe.systems.filter((s) => s.id >= 31_000_000 && s.id < 32_000_000);
    expect(jSpace.length).toBeGreaterThan(2500);
    for (const system of jSpace) expect(wormholes.systems[system.id], system.name).toBeDefined();
    const byClass = (whClass: number) => jSpace.filter((s) => s.whClass === whClass);
    expect(byClass(12).map((s) => wormholes.systems[s.id]?.statics)).toEqual([['Q063', 'V898', 'E587']]);
    expect(byClass(13).length).toBeGreaterThan(0);
    for (const c of [14, 15, 16, 17, 18])
      expect(byClass(c).every((s) => wormholes.systems[s.id]!.statics!.length > 0)).toBe(true);
    // Ordinary classes always have at least one static.
    for (const c of [1, 2, 3, 4, 5, 6])
      expect(
        byClass(c)
          .filter((s) => wormholes.systems[s.id]!.statics!.length === 0)
          .map((s) => s.name),
      ).toEqual([]);
  });

  it('only names wormhole types the SDE knows', () => {
    for (const [id, entry] of Object.entries(wormholes.systems)) {
      for (const code of entry.statics ?? []) expect(types.has(code), `${id} ${code}`).toBe(true);
    }
  });

  it('agrees with the systems checked by hand', () => {
    expect(wormholes.systems[31002531]).toEqual({ statics: ['D845', 'U210'], effect: 'redGiant' });
    expect(wormholes.systems[31000399]).toEqual({ statics: ['B274', 'O477'], effect: 'magnetar' });
    expect(wormholes.systems[31001924]).toEqual({ statics: ['D364'], effect: 'pulsar' });
    expect(wormholes.systems[31000220]).toEqual({ statics: ['N110'], effect: 'blackHole' });
  });

  it('knows ship and prop masses (SDE build 3586130)', () => {
    const ship = (name: string) => wormholes.ships?.find((s) => s.name === name);
    expect(ship('Megathron')).toMatchObject({ id: 641, propSize: 'large', rigs: true, entangler: false });
    expect(wormholes.shipMasses?.[641]).toBe(98_400_000);
    expect(ship('Orca')).toMatchObject({ propSize: 'large', hull: 'industrialCommand' });
    expect(wormholes.shipMasses?.[28606]).toBe(150_000_000);
    for (const hic of ['Onyx', 'Broadsword', 'Devoter', 'Phobos'])
      expect(ship(hic), hic).toMatchObject({ propSize: 'medium', entangler: true });
    expect(ship('Odysseus')?.entangler).toBe(true);
    expect(ship('Tengu')?.propSize).toBe('medium');
    expect(ship('Charon')?.propSize).toBeNull();
    const item = (name: string) => wormholes.fitItems?.find((i) => i.name === name);
    expect(item('1600mm Rolled Tungsten Compact Plates')).toEqual({
      name: '1600mm Rolled Tungsten Compact Plates',
      add: 3_500_000,
      plate: true,
    });
    // Subsystems weigh nothing on the ship (they did: 1 200 to 1 400 t each, wrongly).
    expect(wormholes.fitItems?.filter((i) => /^(Legion|Loki|Proteus|Tengu) /.test(i.name))).toEqual([
      { name: 'Proteus Defensive - Augmented Plating', plates: -37.5 },
    ]);
    expect(wormholes.massModifiers).toEqual({
      prop: { small: 500_000, medium: 5_000_000, large: 50_000_000, capital: 500_000_000 },
      higgsPercent: 100,
      entanglerPercent: -80,
    });
  });

  it('knows the D845 numbers', () => {
    expect(types.get('D845')).toMatchObject({
      targetClass: 7,
      maxStableTimeMinutes: 1440,
      maxStableMass: 5_000_000_000,
      maxJumpMass: 375_000_000,
    });
  });
});
