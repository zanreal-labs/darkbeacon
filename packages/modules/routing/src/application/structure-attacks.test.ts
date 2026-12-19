import { describe, expect, it } from 'vitest';
import { ManualClock } from '@darkbeacon/core';
import type { StructureNotice } from './structure-alerts.js';
import {
  CHARACTER_NOTIFICATIONS_SCOPE,
  notificationFields,
  StructureAttacks,
  type EveNotification,
} from './structure-attacks.js';
import type { CorporationStructure } from './structure-status.js';

const NOW = Date.parse('2026-12-19T22:00:00Z');
const MINUTE = 60_000;

/** As EVE writes it (YAML, an anchor on the structure id). */
const UNDER_ATTACK = `allianceID: 99000001
allianceLinkData:
- showinfo
- 16159
- 99000001
allianceName: Hole Raiders
armorPercentage: 100.0
charID: 2112345678
corpLinkData:
- showinfo
- 2
- 98000001
corpName: Bad Guys Inc
hullPercentage: 100.0
shieldPercentage: 44.61839828493011
solarsystemID: 31001269
structureID: &id001 1053166417442
structureShowInfoData:
- showinfo
- 35832
- *id001
structureTypeID: 35832
`;

const LOST_SHIELDS = `solarsystemID: 31001269
structureID: &id001 1053166417442
structureShowInfoData:
- showinfo
- 35832
- *id001
structureTypeID: 35832
timeLeft: 1728000000000
timestamp: 134105040000000000
vulnerableTime: 9000000000
`;

const BAY: CorporationStructure = {
  structureId: 1053166417442,
  name: 'J164751 - Whatever Bay',
  solarSystemId: 31001269,
  typeId: 35832,
  ownerCorporationId: 98742726,
  status: {
    fuelExpires: NOW + 30 * 24 * 60 * MINUTE,
    state: 'shield_vulnerable',
    stateTimerStart: null,
    stateTimerEnd: null,
    reinforceHour: 19,
    services: [],
    unanchorsAt: null,
    readAt: NOW,
  },
};

function setup(lists: Record<number, EveNotification[]>, read: CorporationStructure | null = BAY) {
  const clock = new ManualClock(NOW);
  const raised: StructureNotice[] = [];
  const told = new Set<string>();
  const asked: number[] = [];
  const attacks = new StructureAttacks({
    characters: {
      withScopes: async (scopes) => (scopes.includes(CHARACTER_NOTIFICATIONS_SCOPE) ? [1, 2] : []),
    },
    reader: {
      notifications: async (id) => {
        asked.push(id);
        return lists[id] ?? [];
      },
    },
    told: {
      has: async (key) => told.has(key),
      add: async (key) => void told.add(key),
      prune: async () => {},
    },
    structure: async () => read,
    notedOn: async () => ['home'],
    systemName: (id) => (id === 31001269 ? 'J164751' : null),
    raise: async (n) => raised.push(n),
    clock,
  });
  return { attacks, raised, clock, asked };
}

const note = (type: string, text: string, at = NOW - 5 * MINUTE, id = 1): EveNotification => ({
  notificationId: id,
  type,
  timestamp: at,
  text,
});

describe('structure attacks', () => {
  it('reads the top-level fields of EVE YAML', () => {
    const f = notificationFields(UNDER_ATTACK);
    expect(f.structureID).toBe('1053166417442');
    expect(f.solarsystemID).toBe('31001269');
    expect(f.corpName).toBe('Bad Guys Inc');
    expect(f.allianceLinkData).toBeUndefined();
  });

  it('tells an attack once on the maps, however many characters got it', async () => {
    const attack = note('StructureUnderAttack', UNDER_ATTACK);
    const { attacks, raised } = setup({ 1: [attack], 2: [{ ...attack, notificationId: 2 }] });
    expect(await attacks.run()).toEqual({ read: 2, sent: 1, failed: 0 });
    expect(raised).toHaveLength(1);
    expect(raised[0]).toMatchObject({
      mapId: 'home',
      kind: 'structure',
      severity: 'danger',
      title: 'Whatever Bay: Under attack',
      body: 'J164751: shield 45%, armor 100%, hull 100%, by Bad Guys Inc [Hole Raiders]',
    });
  });

  it('tells when the timer ends, and names the type when the corporation was never read', async () => {
    const { attacks, raised } = setup({ 1: [note('StructureLostShields', LOST_SHIELDS)] }, null);
    await attacks.run();
    const ends = new Date(NOW - 5 * MINUTE + 172_800_000).toISOString().slice(0, 16).replace('T', ' ');
    expect(raised[0]).toMatchObject({
      title: 'Astrahus: Shields down: armor timer',
      body: `J164751: armor timer ends ${ends} ET`,
    });
  });

  it('leaves old notifications and other types alone, and reads a character every 10 minutes', async () => {
    const { attacks, raised, clock, asked } = setup({
      1: [
        note('StructureUnderAttack', UNDER_ATTACK, NOW - 3 * 60 * MINUTE),
        note('StructureFuelAlert', 'solarsystemID: 31001269\nstructureID: 1053166417442\n'),
      ],
    });
    await attacks.run();
    expect(raised).toHaveLength(0);
    clock.advance(5 * MINUTE);
    await attacks.run();
    expect(asked).toEqual([1, 2]);
    clock.advance(5 * MINUTE);
    await attacks.run();
    expect(asked).toEqual([1, 2, 1, 2]);
  });
});
