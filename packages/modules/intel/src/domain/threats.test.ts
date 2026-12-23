import { describe, expect, it } from 'vitest';
import {
  detectEvictions,
  detectFights,
  findEvictions,
  groupAttackers,
  HOUR,
  MINUTE,
  type Killmail,
  type KillParty,
} from './index.js';

const NOW = Date.UTC(2026, 11, 22, 12);
const GATE = 50_001_248;
const SYSTEM = 30002813;
const HOLE = 31000767;
const ASTRAHUS = 35832;
const METENOX = 81826;
const CAMPERS = 99000002;
const OTHERS = 99000003;

const party = (alliance: number, characterId: number | null = null, shipTypeId = 587): KillParty => ({
  characterId,
  corporationId: alliance - 1_000_000,
  allianceId: alliance,
  factionId: null,
  shipTypeId,
});

let nextId = 1;
/** `pilots` of `by` kill someone of `of` so many minutes ago. */
function kill(over: {
  minutes: number;
  by?: number;
  of?: number;
  pilots?: number;
  victim?: number;
  at?: number | null;
  system?: number;
  category?: number;
  type?: number;
  npc?: boolean;
}): Killmail {
  const id = nextId++;
  const attackers = Array.from({ length: over.pilots ?? 4 }, () => party(over.by ?? CAMPERS));
  return {
    id,
    hash: `h${id}`,
    systemId: over.system ?? SYSTEM,
    locationId: over.at === undefined ? GATE : over.at,
    category: over.category ?? 6,
    time: NOW - over.minutes * MINUTE,
    value: 1e6,
    npc: over.npc ?? false,
    solo: attackers.length === 1,
    victim: party(over.of ?? 99000000 + 100 + id, over.victim ?? 90000000 + id, over.type),
    finalBlow: attackers[0]!,
    attackerCount: attackers.length,
    attackers: groupAttackers(attackers),
  };
}

describe('gate camps', () => {
  it('is one group killing different pilots at one stargate', () => {
    expect(detectFights([kill({ minutes: 30 }), kill({ minutes: 5, pilots: 6 })], NOW)).toEqual([
      {
        kind: 'gate-camp',
        systemId: SYSTEM,
        since: NOW - 30 * MINUTE,
        lastAt: NOW - 5 * MINUTE,
        kills: 2,
        pilots: 6,
        structures: 0,
        value: 2e6,
        gateId: GATE,
        groups: [{ kind: 'alliance', id: CAMPERS, pilots: 6 }],
      },
    ]);
  });

  it('needs the same gate, the same group and more than one victim', () => {
    expect(detectFights([kill({ minutes: 5 })], NOW)).toEqual([]);
    expect(detectFights([kill({ minutes: 9 }), kill({ minutes: 5, at: GATE + 1 })], NOW)).toEqual([]);
    expect(detectFights([kill({ minutes: 9 }), kill({ minutes: 5, by: OTHERS })], NOW)).toEqual([]);
    expect(
      detectFights([kill({ minutes: 9, victim: 90000001 }), kill({ minutes: 5, victim: 90000001 })], NOW),
    ).toEqual([]);
    // Not at a stargate: a planet's id, or none known.
    expect(
      detectFights([kill({ minutes: 9, at: 40_178_000 }), kill({ minutes: 5, at: 40_178_000 })], NOW),
    ).toEqual([]);
  });

  it('asks one more victim of a lone pilot', () => {
    const two = [kill({ minutes: 20, pilots: 1 }), kill({ minutes: 10, pilots: 1 })];
    expect(detectFights(two, NOW)).toEqual([]);
    expect(detectFights([...two, kill({ minutes: 5, pilots: 1 })], NOW)).toMatchObject([{ kills: 3 }]);
  });

  it('leaves out NPC kills and pods, and ends 40 minutes after the last kill', () => {
    expect(detectFights([kill({ minutes: 9, npc: true }), kill({ minutes: 5 })], NOW)).toEqual([]);
    expect(detectFights([kill({ minutes: 9, type: 670 }), kill({ minutes: 5 })], NOW)).toEqual([]);
    const camp = [kill({ minutes: 20 }), kill({ minutes: 10 })];
    expect(detectFights(camp, NOW + 30 * MINUTE)).toHaveLength(1);
    expect(detectFights(camp, NOW + 31 * MINUTE)).toEqual([]);
  });
});

describe('battles', () => {
  const fight = () => [
    kill({ minutes: 18, by: CAMPERS, of: OTHERS, pilots: 12 }),
    kill({ minutes: 16, by: OTHERS, of: CAMPERS, pilots: 10 }),
    kill({ minutes: 12, by: CAMPERS, of: OTHERS, pilots: 14 }),
    kill({ minutes: 8, by: OTHERS, of: CAMPERS, pilots: 9 }),
    kill({ minutes: 4, by: CAMPERS, of: OTHERS, pilots: 11 }),
  ];

  it('is two sides losing ships, and hides the camp on the same gate', () => {
    expect(detectFights(fight(), NOW)).toMatchObject([
      {
        kind: 'battle',
        kills: 5,
        pilots: 24,
        gateId: null,
        groups: [
          { id: CAMPERS, pilots: 14 },
          { id: OTHERS, pilots: 10 },
        ],
      },
    ]);
  });

  it('is over 20 minutes after the last kill', () => {
    expect(detectFights(fight(), NOW + 17 * MINUTE).map((t) => t.kind)).not.toContain('battle');
  });

  it('is not one side farming, nor many lone gankers', () => {
    const farm = Array.from({ length: 6 }, (_, i) => kill({ minutes: i + 1, pilots: 30, at: null }));
    expect(detectFights(farm, NOW)).toEqual([]);
    const gankers = Array.from({ length: 30 }, (_, i) =>
      kill({ minutes: i + 1, pilots: 1, by: 99000200 + i, of: 99000200 + ((i + 1) % 30), at: null }),
    );
    expect(detectFights(gankers, NOW)).toEqual([]);
  });
});

describe('evictions', () => {
  const structure = (minutes: number, over: Partial<Parameters<typeof kill>[0]> = {}) =>
    kill({ minutes, category: 65, type: ASTRAHUS, system: HOLE, at: null, pilots: 20, ...over });
  const ship = (minutes: number) => kill({ minutes, system: HOLE, at: null, by: OTHERS });

  it('is an Upwell structure lost with a second one, a starbase counting', () => {
    expect(detectEvictions([structure(60), structure(30, { category: 23, type: 16213 })], NOW)).toMatchObject(
      [{ kind: 'eviction', systemId: HOLE, structures: 2, kills: 0, groups: [{ id: CAMPERS, pilots: 20 }] }],
    );
  });

  it('is a structure lost in a fight, whoever else shot ships left out of the groups', () => {
    expect(detectEvictions([ship(300), ship(200), structure(60), ship(10)], NOW)).toMatchObject([
      { structures: 1, kills: 3, lastAt: NOW - 10 * MINUTE, groups: [{ id: CAMPERS }] },
    ]);
  });

  it('is not an abandoned structure shot alone, a moon drill or a starbase', () => {
    expect(detectEvictions([structure(60), ship(20)], NOW)).toEqual([]);
    expect(detectEvictions([structure(60, { type: METENOX }), ship(3), ship(2), ship(1)], NOW)).toEqual([]);
    expect(detectEvictions([structure(60, { category: 23 }), structure(50, { category: 23 })], NOW)).toEqual(
      [],
    );
  });

  it('is found when it is over too, two far apart as two, newest first', () => {
    const DAY = 24 * 60;
    const old = [structure(10 * DAY), structure(9 * DAY)];
    const recent = [structure(3 * DAY), structure(2 * DAY), ship(2 * DAY - 60), ship(DAY)];
    const found = findEvictions([...old, ...recent], NOW);
    // What dies a day after the last structure is not part of it.
    expect(found).toMatchObject([
      { structures: 2, kills: 1, value: 3e6 },
      { structures: 2, kills: 0, value: 2e6 },
    ]);
    expect(detectEvictions([...old, ...recent], NOW)).toEqual([]);
  });

  it('is over after 12 quiet hours', () => {
    const siege = [structure(120), structure(60)];
    expect(detectEvictions(siege, NOW + 11 * HOUR)).toHaveLength(1);
    expect(detectEvictions(siege, NOW + 11 * HOUR + 1)).toEqual([]);
  });
});
