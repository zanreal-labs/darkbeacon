import { describe, expect, it } from 'vitest';
import type { Actor } from '@darkbeacon/core';
import type { ConnectionDto, UniverseSystemDto } from '@darkbeacon/shared';
import type { HubRepository, PilotDirectory, RoutingUniverse } from '../ports/index.js';
import { Router } from './router.js';
import { RouteQueries } from './routes.js';

const system = (id: number, name: string, security: number, whClass: number): UniverseSystemDto => ({
  id,
  name,
  regionName: 'Region',
  constellationName: 'C',
  security,
  whClass,
  statics: [],
  effect: null,
});

// The chain: Home with holes to a high-sec, a low-sec and a null-sec mouth.
const HOME = 100;
const TROSQUESERE = 1;
const TAMA = 2;
const K6 = 3;
// The map's Routes, Map tab: seven destinations.
const AMARR = 10;
const C_J6MT = 11;
const DODIXIE = 12;
const HEK = 13;
const JITA = 14;
const RENS = 15;
const UALX = 16;
// Systems on the way.
const BOTANE = 20;
const ASHAB = 21;
const AMAMAKE = 22;
const LS1 = 23;
const NS1 = 24;

const SYSTEMS = [
  system(HOME, 'J164751', -1, 3),
  system(TROSQUESERE, 'Trosquesere', 0.87, 7),
  system(TAMA, 'Tama', 0.28, 8),
  system(K6, 'K-6K16', -0.3, 9),
  system(AMARR, 'Amarr', 0.95, 7),
  system(C_J6MT, 'C-J6MT', -0.29, 9),
  system(DODIXIE, 'Dodixie', 0.87, 7),
  system(HEK, 'Hek', 0.8, 7),
  system(JITA, 'Jita', 0.95, 7),
  system(RENS, 'Rens', 0.89, 7),
  system(UALX, 'UALX-3', -0.19, 9),
  system(BOTANE, 'Botane', 0.88, 7),
  system(ASHAB, 'Ashab', 0.91, 7),
  system(AMAMAKE, 'Amamake', 0.44, 8),
  system(LS1, 'Old Man Star', 0.34, 8),
  system(NS1, 'Y-MPWL', -0.1, 9),
];

/**
 * Dodixie is a gate from the high-sec mouth. Amarr is a gate from the low-sec mouth, or three
 * high-sec gates from the high-sec one. Rens is past low-sec Amamake only, C-J6MT a gate from
 * the null-sec mouth, UALX-3 through low- and null-sec. Hek and Jita have no way in.
 */
const LINKS: Array<[number, number]> = [
  [TROSQUESERE, DODIXIE],
  [TROSQUESERE, BOTANE],
  [BOTANE, ASHAB],
  [ASHAB, AMARR],
  [TAMA, AMARR],
  [TAMA, AMAMAKE],
  [AMAMAKE, RENS],
  [K6, C_J6MT],
  [TAMA, LS1],
  [LS1, NS1],
  [NS1, UALX],
  [HEK, JITA],
];
const GATES = new Map<number, number[]>();
for (const [a, b] of LINKS) {
  GATES.set(a, [...(GATES.get(a) ?? []), b]);
  GATES.set(b, [...(GATES.get(b) ?? []), a]);
}
const universe: RoutingUniverse = {
  getSystem: (id) => SYSTEMS.find((s) => s.id === id) ?? null,
  systems: () => SYSTEMS,
  gateNeighbours: (id) => GATES.get(id) ?? [],
};

const hole = (id: string, source: number, target: number) =>
  ({
    id,
    source,
    target,
    type: 'wormhole',
    timeStatus: 'normal',
    massStatus: 'normal',
    shipSize: 'large',
    dangerous: false,
    bubbled: 'none',
  }) as unknown as ConnectionDto;

const VIEWER: Actor = { kind: 'account', id: 'viewer', instanceRole: 'user' };
const DESTINATIONS = [AMARR, C_J6MT, DODIXIE, HEK, JITA, RENS, UALX];

function setup(destinations: number[] = DESTINATIONS) {
  const chainSystems = [HOME, TROSQUESERE, TAMA, K6];
  const router = new Router({
    universe,
    chains: {
      chain: async () => ({
        systems: chainSystems.map((id) => ({
          solarSystemId: id,
          visible: true,
          ...(id === HOME ? { status: 'home' as const } : {}),
        })),
        connections: [hole('c1', HOME, TROSQUESERE), hole('c2', HOME, TAMA), hole('c3', HOME, K6)],
      }),
    },
  });
  const hubs = {
    mapHubs: async () => destinations,
    personalHubs: async () => [],
  } as unknown as HubRepository;
  return new RouteQueries({
    router,
    universe,
    hubs,
    pilots: {} as PilotDirectory,
    access: { roleOf: async () => 'viewer', mapsFor: async () => [] },
  });
}

describe('the way home', () => {
  it("lists every destination of the map's Routes with a connection, as the panel routes it", async () => {
    const queries = setup();
    const wayHome = await queries.wayHome('m');
    expect(wayHome.home).toEqual({ solarSystemId: HOME, name: 'J164751' });
    expect(wayHome.routes.map((r) => [r.hub.name, r.jumps, r.mouth.name, r.spaces])).toEqual([
      ['Amarr', 2, 'Tama', ['high', 'low']],
      ['C-J6MT', 2, 'K-6K16', ['null']],
      ['Dodixie', 2, 'Trosquesere', ['high']],
      ['Rens', 3, 'Tama', ['high', 'low']],
      // Amarr's shortest way leaves high-sec: its longer high-sec way is a route of its own.
      ['Amarr', 4, 'Trosquesere', ['high']],
      ['UALX-3', 4, 'Tama', ['low', 'null']],
    ]);

    // The same routes the Routes panel shows from Home with the options every member starts with;
    // Hek and Jita there say "No connection" and are left out of the way home.
    const panel = await queries.hubRoutes(VIEWER, 'm', { from: HOME, hubs: 'map', mode: 'shortest' });
    expect(panel.routes.map((r) => [r.name, r.jumps])).toEqual([
      ['Amarr', 2],
      ['C-J6MT', 2],
      ['Dodixie', 2],
      ['Rens', 3],
      ['UALX-3', 4],
      ['Hek', null],
      ['Jita', null],
    ]);
    const shortest = new Map(panel.routes.map((r) => [r.name, r.jumps]));
    const firsts = wayHome.routes.filter(
      (r, k) => wayHome.routes.findIndex((o) => o.hub.name === r.hub.name) === k,
    );
    expect(firsts.every((r) => shortest.get(r.hub.name) === r.jumps)).toBe(true);
  });

  it("lists only the map's own hubs: no trade hub stands in for them", async () => {
    expect((await setup([]).wayHome('m')).routes).toEqual([]);
    expect((await setup([HEK, JITA]).wayHome('m')).routes).toEqual([]);
  });
});
