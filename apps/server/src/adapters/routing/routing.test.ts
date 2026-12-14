import { beforeEach, describe, expect, it } from 'vitest';
import { mapStream } from '@darkbeacon/core';
import { describeEachDialect } from '@darkbeacon/db/testing';
import { ConnectionUseCases, MapUseCases, SystemUseCases, type ChainMap } from '@darkbeacon/mapping';
import {
  BridgeEdgeSource,
  closedLevels,
  displaySecurity,
  ExitsPublisher,
  findRoute,
  HubAdmin,
  isHighSecSpace,
  policyFor,
  policeAttack,
  RouteGraph,
  RouteQueries,
  Router,
  type PilotDirectory,
  type TheraFeed,
} from '@darkbeacon/routing';
import type { RouteMode } from '@darkbeacon/shared';
import { account, mappingTestPorts } from '../mapping/testing.js';
import { StaticUniverseCatalog } from '../universe/static-universe-catalog.js';
import { MappingChainSource } from './esi-adapters.js';
import { KyselyHubRepository } from './kysely-hub-repository.js';
import { KyselyBridgeRepository } from './kysely-routing-repositories.js';

const universe = StaticUniverseCatalog.load('/nonexistent');

const S = {
  jita: 30000142,
  amarr: 30002187,
  dodixie: 30002659,
  rens: 30002510,
  hek: 30002053,
  perimeter: 30000144,
  nourvukaiken: 30001376,
  tama: 30002813,
  amamake: 30002537,
  rancer: 30002718,
  home: 31002531, // J014348, C3, statics D845 (HS) and U210 (LS)
  c2: 31000399, // J130256, C2, statics B274 (HS) and O477 (C3)
} as const;

describe('route engine on the real universe', () => {
  const graph = new RouteGraph(new Router({ universe, chains: { chain: async () => null } }).base);
  const jumps = (from: number, to: number, mode: RouteMode = 'shortest', closed = 0) => {
    const steps = findRoute(graph, from, to, policyFor(mode, closed));
    return steps ? steps.length - 1 : null;
  };
  const path = (from: number, to: number, mode: RouteMode, closed = 0) =>
    (findRoute(graph, from, to, policyFor(mode, closed)) ?? []).map((s) => universe.getSystem(s.id)!);

  it('matches the jump counts ESI gives for the shortest routes between trade hubs', () => {
    // POST https://esi.evetech.net/route/{origin}/{destination} with preference Shorter, 2026-10-12.
    expect(jumps(S.jita, S.amarr)).toBe(11);
    expect(jumps(S.jita, S.dodixie)).toBe(12);
    expect(jumps(S.jita, S.rens)).toBe(15);
    expect(jumps(S.jita, S.hek)).toBe(9);
    expect(jumps(S.jita, S.perimeter)).toBe(1);
    expect(jumps(S.jita, S.jita)).toBe(0);
  });

  it('counts Gyng two jumps from Rens and four from Hek, as ESI does', () => {
    // GET https://esi.evetech.net/latest/route/30002529/30002510/?flag=shortest answers Gyng, Frarn,
    // Rens, and to 30002053 Gyng, Onga, Pator, Eystur, Hek (2026-12-08). The owner doubted the
    // Routes widget's 2 and 4 from Gyng: they are the stargates' own counts.
    const gyng = 30002529;
    expect(path(gyng, S.rens, 'shortest').map((s) => s.name)).toEqual(['Gyng', 'Frarn', 'Rens']);
    expect(path(gyng, S.hek, 'shortest').map((s) => s.name)).toEqual([
      'Gyng',
      'Onga',
      'Pator',
      'Eystur',
      'Hek',
    ]);
    // All high-sec, so the safer and high-sec modes take the same ways.
    expect(jumps(gyng, S.rens, 'safer')).toBe(2);
    expect(jumps(gyng, S.hek, 'highsec')).toBe(4);
  });

  it('never routes through Zarzakh, although ESI routes do', () => {
    // GET https://esi.evetech.net/route/30002086/30003841/ answers Turnur, Zarzakh, Alsavoinon
    // (2026-10-12), but a ship entering Zarzakh by gate may only leave by that gate for 6 hours.
    const turnur = 30002086;
    const alsavoinon = 30003841;
    const zarzakh = 30100000;
    expect(universe.gateNeighbours(zarzakh)).toEqual([30001041, 30001269, turnur, alsavoinon]);
    const route = path(turnur, alsavoinon, 'shortest');
    expect(route.length - 1).toBeGreaterThan(2);
    expect(route.map((s) => s.id)).not.toContain(zarzakh);
    expect(jumps(turnur, zarzakh)).toBe(1);
    expect(jumps(zarzakh, alsavoinon)).toBe(1);
  });

  it('keeps high-sec only routes in high-sec and they are never shorter', () => {
    const route = path(S.jita, S.amarr, 'highsec');
    // The fewest jumps through true security >= 0.45 only (an independent breadth-first search over
    // the same data agrees). ESI's "Safer" preference takes 45: it also weighs security inside
    // high-sec, so it is no reference for this mode.
    expect(route.length - 1).toBe(34);
    expect(jumps(S.jita, S.amarr, 'highsec')).toBeGreaterThan(jumps(S.jita, S.amarr)!);
    expect(route.every((s) => isHighSecSpace(s))).toBe(true);
    expect(path(S.jita, S.amarr, 'safer').every((s) => isHighSecSpace(s))).toBe(true);
  });

  it('never takes an outlaw into high-sec (true security 0.45 and up)', () => {
    expect(jumps(S.jita, S.tama, 'outlaw')).toBeNull(); // every gate out of Jita leads to high-sec
    const route = path(S.tama, S.amamake, 'outlaw');
    expect(route.length).toBeGreaterThan(2);
    expect(route.every((s) => s.security < 0.45)).toBe(true);
    expect(jumps(S.tama, S.jita, 'outlaw')).toBeNull();
  });

  it('keeps a pilot out of the systems where faction police attack them', () => {
    for (const status of [-2.0, -3.2, -4.6]) {
      const closed = closedLevels(status);
      const route = path(S.rancer, S.jita, 'pilot', closed);
      expect(
        route.slice(1).every((s) => !policeAttack(s.security, status)),
        String(status),
      ).toBe(true);
    }
    // A pilot in good standing goes the shortest way.
    expect(jumps(S.jita, S.amarr, 'pilot', closedLevels(1.5))).toBe(11);
    // Jita shows 0.9: closed from -2.5 down.
    expect(displaySecurity(universe.getSystem(S.jita)!.security)).toBe(0.9);
    expect(jumps(S.rancer, S.jita, 'pilot', closedLevels(-2.4))).not.toBeNull();
    expect(jumps(S.rancer, S.jita, 'pilot', closedLevels(-2.5))).toBeNull();
  });
});

const alice = account('alice');
const bob = account('bob');

const pilots: PilotDirectory = {
  ownerOf: async (id) => (id === 9001 ? 'alice' : null),
  securityStatus: async () => -5,
  scopes: async () => [],
  accessToken: async () => null,
  charactersOf: async () => [],
  affiliation: async () => null,
};

describeEachDialect('routing over a map', (t) => {
  let env: ReturnType<typeof mappingTestPorts>;
  let map: ChainMap;
  let router: Router;
  let queries: RouteQueries;
  let hubs: HubAdmin;
  let publisher: ExitsPublisher;
  let systems: SystemUseCases;
  let connections: ConnectionUseCases;

  beforeEach(async () => {
    env = mappingTestPorts(t.db);
    env.ports.universe = universe;
    map = await new MapUseCases(env.ports).create(alice, { name: 'Chain' });
    env.access.grant('bob', map.id, 'viewer');
    systems = new SystemUseCases(env.ports);
    connections = new ConnectionUseCases(env.ports);
    router = new Router({ universe, chains: new MappingChainSource(env.ports) });
    const repo = new KyselyHubRepository(t.db);
    queries = new RouteQueries({ router, universe, hubs: repo, pilots, access: env.access });
    hubs = new HubAdmin({
      hubs: repo,
      queries,
      universe,
      access: env.access,
      events: env.ports.events,
      uow: t.db,
      clock: env.clock,
    });
    publisher = new ExitsPublisher({ queries, events: env.ports.events, clock: env.clock });
    for (const id of [S.home, S.tama, S.c2]) await systems.add(alice, map.id, { solarSystemId: id });
    await connections.add(alice, map.id, { source: S.home, target: S.tama });
    await connections.add(alice, map.id, { source: S.home, target: S.c2 });
    router.invalidate(map.id);
  });

  const eventsOf = async (type: string) =>
    (await env.ports.events.readSince(mapStream(map.id), 0)).filter((e) => e.type === type);

  it('routes out of the chain through its wormholes', async () => {
    const route = await queries.route(bob, map.id, { from: S.c2, to: S.jita, mode: 'shortest' });
    expect(route.steps.slice(0, 3).map((s) => [s.name, s.via])).toEqual([
      ['J130256', 'start'],
      ['J014348', 'wormhole'],
      ['Tama', 'wormhole'],
    ]);
    expect(route.steps[1]).toMatchObject({ classLabel: 'C3', connectionId: expect.any(String) as string });
    expect(route.jumps).toBe(route.steps.length - 1);
    expect(route.steps.at(-1)?.name).toBe('Jita');

    // Skipping EOL connections closes the way out.
    const tamaLink = (await env.ports.connections.findBetween(map.id, S.home, S.tama))!;
    await connections.update(alice, map.id, tamaLink.id, { timeStatus: 'eol' });
    router.invalidate(map.id);
    expect(
      (await queries.route(bob, map.id, { from: S.c2, to: S.jita, mode: 'shortest', skip: ['eol'] })).jumps,
    ).toBeNull();
    expect((await queries.route(bob, map.id, { from: S.c2, to: S.jita, mode: 'shortest' })).jumps).toBe(
      route.jumps,
    );
    // So does avoiding Tama.
    expect(
      (await queries.route(bob, map.id, { from: S.c2, to: S.jita, mode: 'shortest', avoid: [S.tama] })).jumps,
    ).toBeNull();
  });

  it('needs a security status for the pilot mode, from an own character or given', async () => {
    await expect(
      queries.route(alice, map.id, { from: S.tama, to: S.jita, mode: 'pilot' }),
    ).rejects.toMatchObject({
      code: 'validation',
    });
    await expect(
      queries.route(bob, map.id, { from: S.tama, to: S.jita, mode: 'pilot', characterId: 9001 }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const outlaw = await queries.route(alice, map.id, {
      from: S.tama,
      to: S.jita,
      mode: 'pilot',
      characterId: 9001,
    });
    expect(outlaw).toMatchObject({ jumps: null, securityStatus: -5 });
    const fine = await queries.route(alice, map.id, {
      from: S.tama,
      to: S.jita,
      mode: 'pilot',
      securityStatus: 0,
    });
    expect(fine.jumps).toBe(
      (await queries.route(alice, map.id, { from: S.tama, to: S.jita, mode: 'shortest' })).jumps,
    );
  });

  it('lists exits with the nearest hub, and statics that lead to known space', async () => {
    const { exits } = await queries.exits(bob, map.id, { mode: 'shortest' });
    expect(exits.map((e) => [e.kind, e.name])).toEqual([
      ['connected', 'Tama'],
      ['static', 'J014348'],
      ['static', 'J130256'],
    ]);
    const tama = exits[0]!;
    expect(tama).toMatchObject({ classLabel: 'LS', chainSystemId: S.home });
    expect(tama.nearest).toMatchObject({ kind: 'trade', name: 'Jita' });
    expect(tama.nearest!.jumps).toBe(tama.hubs[0]!.jumps);
    expect(tama.hubs.map((h) => h.name)).toEqual(
      expect.arrayContaining(['Jita', 'Amarr', 'Dodixie', 'Rens', 'Hek']),
    );
    // U210 (low-sec) is the Tama hole, so only D845 is left open; B274 of the C2 too.
    expect(exits[1]!.statics).toEqual([{ code: 'D845', destination: 'hs' }]);
    expect(exits[2]!.statics).toEqual([{ code: 'B274', destination: 'hs' }]);
  });

  it("routes the widget through EVE-Scout's holes, an exit's hubs never through one", async () => {
    // The widget takes the holes the viewer's options allow (Dodixie 19 through a Turnur hole
    // where the gates take 44). An exit's hubs never take a hole, whatever the options (this map
    // has no bridges, so they are the stargates' jumps here).
    await hubs.setMapHubs(alice, map.id, [S.jita, S.amarr, S.dodixie, S.rens, S.hek]);
    const thera = 31000005;
    const nextToDodixie = universe.gateNeighbours(S.dodixie)[0]!;
    const hole = (b: number) => ({
      a: thera,
      b,
      via: 'wormhole' as const,
      connectionId: null,
      origin: 'eve-scout' as const,
      state: {
        timeStatus: 'normal' as const,
        massStatus: 'fresh' as const,
        shipSize: 'large' as const,
        dangerous: false,
        bubbled: 'none' as const,
      },
    });
    router.addEdgeSource({ edges: async () => [hole(S.tama), hole(nextToDodixie)] });

    const widget = await queries.hubRoutes(bob, map.id, { from: S.tama, hubs: 'map', mode: 'shortest' });
    const dodixie = widget.routes.find((r) => r.solarSystemId === S.dodixie)!;
    // Tama, Thera, the system next to Dodixie, Dodixie.
    expect(dodixie.jumps).toBe(3);
    expect(dodixie.steps.filter((s) => s.edge === 'eve-scout')).toHaveLength(2);

    // A route through the holes says which hole each step takes: what to scan for, from where.
    const listed = (a: number, b: number) => ({
      id: `hole-${b === thera ? a : b}`,
      hubSystemId: thera,
      solarSystemId: b === thera ? a : b,
      hubSignature: 'ABC-123',
      signature: 'XYZ-987',
      whType: 'Q063',
      maxShipSize: 'large',
      remainingHours: 10,
      expiresAt: null,
      updatedAt: null,
    });
    const withHoles = new RouteQueries({
      router,
      universe,
      hubs: new KyselyHubRepository(t.db),
      pilots,
      access: env.access,
      thera: { hole: listed } as unknown as TheraFeed,
    });
    const trip = await withHoles.route(bob, map.id, { from: S.tama, to: S.dodixie, mode: 'shortest' });
    expect(trip.steps.map((s) => s.hole?.id ?? null)).toEqual([
      null,
      `hole-${S.tama}`,
      `hole-${nextToDodixie}`,
      null,
    ]);

    // The map-wide exits (what every viewer's snapshot carries) and the viewer's own, in any mode
    // and with any options: no hole, the shortest way.
    const shared = (await queries.sharedExits(map.id)).find((e) => e.solarSystemId === S.tama)!;
    expect(shared.hubs.find((h) => h.solarSystemId === S.dodixie)!.jumps).toBe(8);
    const gates = new RouteGraph(router.base);
    for (const query of [
      { mode: 'shortest' },
      { mode: 'safer' },
      { mode: 'outlaw' },
      { mode: 'shortest', thera: true, bridges: true },
    ] as const) {
      const { mode, exits } = await queries.exits(bob, map.id, query);
      expect(mode).toBe('shortest');
      const tama = exits.find((e) => e.solarSystemId === S.tama)!;
      expect(tama.nearest).toEqual(shared.nearest);
      for (const hub of tama.hubs)
        expect(hub.jumps, `${query.mode} ${hub.name}`).toBe(
          findRoute(gates, S.tama, hub.solarSystemId, policyFor('shortest'))!.length - 1,
        );
    }
  });

  it('suggests low-sec staging systems to outlaws', async () => {
    const hubsOfTama = (await queries.hubDistances(bob, map.id, { from: S.tama, mode: 'outlaw' })).filter(
      (h) => h.kind !== 'map',
    );
    expect(hubsOfTama.every((h) => h.kind === 'staging')).toBe(true);
    expect(hubsOfTama.map((h) => h.near?.name).sort()).toEqual(['Amarr', 'Dodixie', 'Hek', 'Jita', 'Rens']);
    for (const hub of hubsOfTama) {
      expect(hub.security).toBeLessThan(0.45);
      expect(hub.security).toBeGreaterThan(0);
      // Staging systems lie in low-sec an outlaw can reach without high-sec.
      expect(hub.jumps, hub.name).not.toBeNull();
    }
  });

  it('keeps map and personal hubs, and publishes map hub changes', async () => {
    await expect(hubs.setMapHubs(bob, map.id, [S.amamake])).rejects.toMatchObject({ code: 'forbidden' });
    expect(await hubs.setMapHubs(alice, map.id, [S.amamake, S.amamake, S.rancer])).toEqual([
      {
        solarSystemId: S.amamake,
        name: 'Amamake',
        security: expect.any(Number) as number,
        kind: 'map',
        near: null,
      },
      {
        solarSystemId: S.rancer,
        name: 'Rancer',
        security: expect.any(Number) as number,
        kind: 'map',
        near: null,
      },
    ]);
    expect((await eventsOf('routes.hubs_changed')).map((e) => e.data)).toEqual([
      { hubs: await queries.mapHubs(map.id) },
    ]);
    await expect(hubs.setMapHubs(alice, map.id, [1])).rejects.toMatchObject({ code: 'validation' });

    expect(await hubs.setPersonalHubs(bob, [S.perimeter])).toMatchObject([
      { name: 'Perimeter', kind: 'personal' },
    ]);
    const seen = await queries.hubs(bob, map.id);
    expect(seen.trade.map((h) => h.name)).toEqual(['Jita', 'Amarr', 'Dodixie', 'Rens', 'Hek']);
    expect(seen.map.map((h) => h.name)).toEqual(['Amamake', 'Rancer']);
    expect(seen.personal.map((h) => h.name)).toEqual(['Perimeter']);
    expect((await queries.hubs(alice, map.id)).personal).toEqual([]);

    const distances = await queries.hubDistances(bob, map.id, { from: S.tama, mode: 'shortest' });
    expect(distances.map((d) => d.kind)).toEqual(expect.arrayContaining(['trade', 'map', 'personal']));
    expect(distances.map((d) => d.jumps)).toEqual([...distances.map((d) => d.jumps)].sort((a, b) => a! - b!));

    await hubs.forgetMap(map.id);
    expect(await queries.mapHubs(map.id)).toEqual([]);
  });

  it('publishes exits when they change, and only then', async () => {
    expect(await publisher.refresh(map.id)).toHaveLength(3);
    expect(await publisher.refresh(map.id)).toBeNull();
    const link = (await env.ports.connections.findBetween(map.id, S.home, S.tama))!;
    await connections.remove(alice, map.id, link.id);
    router.invalidate(map.id);
    const exits = await publisher.refresh(map.id);
    expect(exits?.map((e) => e.name)).toEqual(['J014348', 'J130256']);
    expect(exits?.[0]?.statics.map((s) => s.code)).toEqual(['D845', 'U210']);
    expect((await eventsOf('routes.exits_changed')).length).toBe(2);
    expect(await queries.sharedExits(map.id)).toEqual(exits);
  });

  it('computes shared exits once per state of the chain and its hubs', async () => {
    const first = queries.sharedExits(map.id);
    expect(queries.sharedExits(map.id)).toBe(first);
    const exits = await first;
    // Hubs changed: the exits are computed again, the route tables are kept.
    router.forgetDerived(map.id);
    const again = queries.sharedExits(map.id);
    expect(again).not.toBe(first);
    expect(await again).toEqual(exits);
    // The chain changed: everything goes.
    const link = (await env.ports.connections.findBetween(map.id, S.home, S.tama))!;
    await connections.remove(alice, map.id, link.id);
    router.invalidate(map.id);
    expect((await queries.sharedExits(map.id)).map((e) => e.name)).toEqual(['J014348', 'J130256']);
  });

  it('routes to the map hubs out of a chain whose holes are all end of life', async () => {
    // A chain like the one behind "No connection" on every hub: home C3 J164751 -> C2 J110043,
    // which leads to Charmerout (high-sec) and S9X-AX (null-sec), every hole marked EOL.
    const C = { home: 31001269, c2: 31000429, charmerout: 30004976, s9x: 30003741 };
    const shck = await new MapUseCases(env.ports).create(alice, { name: 'SHCK' });
    env.access.grant('bob', shck.id, 'viewer');
    for (const id of Object.values(C)) await systems.add(alice, shck.id, { solarSystemId: id });
    for (const [a, b] of [
      [C.home, C.c2],
      [C.c2, C.charmerout],
      [C.c2, C.s9x],
    ] as const) {
      const link = await connections.add(alice, shck.id, { source: a, target: b });
      await connections.update(alice, shck.id, link.id, { timeStatus: 'eol' });
    }
    await hubs.setMapHubs(alice, shck.id, [S.jita, S.amarr, S.dodixie, S.rens, S.hek]);
    router.invalidate(shck.id);

    const fromHome = await queries.hubRoutes(bob, shck.id, { from: C.home, hubs: 'map', mode: 'shortest' });
    // Out through Charmerout: two holes, then Charmerout's seven gates to Dodixie.
    expect(fromHome.routes.map((r) => [r.name, r.jumps])).toEqual([
      ['Dodixie', 9],
      ['Jita', 13],
      ['Hek', 14],
      ['Rens', 18],
      ['Amarr', 19],
    ]);
    expect(fromHome.unreachable).toBeUndefined();
    expect(fromHome.routes[0]!.steps.slice(0, 3).map((s) => [s.name, s.via])).toEqual([
      ['J164751', 'start'],
      ['J110043', 'wormhole'],
      ['Charmerout', 'wormhole'],
    ]);
    // Skipping EOL holes leaves the home system no way out: every hub has no route.
    const noEol = await queries.hubRoutes(bob, shck.id, {
      from: C.home,
      hubs: 'map',
      mode: 'shortest',
      skip: ['eol'],
    });
    expect(noEol.routes.every((r) => r.jumps === null)).toBe(true);
    expect(noEol.unreachable).toBe('no-exit');
    // Known space reached, but the mode keeps every (high-sec) hub out of reach.
    const outlaw = await queries.hubRoutes(bob, shck.id, { from: C.home, hubs: 'map', mode: 'outlaw' });
    expect(outlaw).toMatchObject({ unreachable: 'options' });

    // Once the holes are gone (the sweeper removes expired ones), only the home is left.
    for (const id of [C.c2, C.charmerout, C.s9x]) await systems.remove(alice, shck.id, id);
    router.invalidate(shck.id);
    const alone = await queries.hubRoutes(bob, shck.id, { from: C.home, hubs: 'map', mode: 'shortest' });
    expect(alone.routes.map((r) => r.jumps)).toEqual([null, null, null, null, null]);
    expect(alone.unreachable).toBe('isolated');
  });

  it("gives each exit its own way to the hubs: stargates and the map's bridges, never the chain or a hole", async () => {
    // The report, on the map "Dziewicze Dziury" (2026-12-08): under the exit Z19-B8 (The Spire,
    // null-sec) the chip said "Rens 6j". That way went back into the chain: Z19-B8, the home C3
    // J164751, J154642, J132048 and out of Gyng, two gates from Rens. By stargates Rens is 27
    // jumps from Z19-B8; the chain is the same as on the map then.
    const C = {
      home: 31001269, // J164751, C3
      c3: 31000966, // J154642, C3
      c2: 31000634, // J132048, C2
      z19: 30001582, // Z19-B8, null-sec, The Spire
      gyng: 30002529, // Gyng, high-sec, Heimatar
      harroule: 30003793,
      aldranette: 30003837,
      seshala: 30003898,
    };
    const dd = await new MapUseCases(env.ports).create(alice, { name: 'Dziewicze Dziury' });
    env.access.grant('bob', dd.id, 'viewer');
    for (const id of Object.values(C)) await systems.add(alice, dd.id, { solarSystemId: id });
    for (const [a, b] of [
      [C.home, C.z19],
      [C.home, C.aldranette],
      [C.home, C.c3],
      [C.c3, C.harroule],
      [C.c3, C.c2],
      [C.c2, C.gyng],
      [C.c2, C.seshala],
    ] as const)
      await connections.add(alice, dd.id, { source: a, target: b });
    // The map's hubs as on the map then: the trade hubs, C-J6MT, UALX-3 and Van.
    const cj6mt = 30000772;
    await hubs.setMapHubs(alice, dd.id, [
      S.jita,
      S.amarr,
      S.dodixie,
      S.rens,
      S.hek,
      cj6mt,
      30004807,
      30004230,
    ]);
    // A Thera hole next to Z19-B8 and one next to Hek: neither may shorten an exit's hint. An
    // Ansiblex out of Z19-B8 does (the owner, 2026-12-14: under 04EI-U the chip said "C-J6MT 10j"
    // by stargates while the Routes panel, over the map's bridges, said 6).
    const thera = 31000005;
    const state = {
      timeStatus: 'normal' as const,
      massStatus: 'fresh' as const,
      shipSize: 'large' as const,
      dangerous: false,
      bubbled: 'none' as const,
    };
    const hole = (b: number) => ({
      a: thera,
      b,
      via: 'wormhole' as const,
      connectionId: null,
      origin: 'eve-scout' as const,
      state,
    });
    router.addEdgeSource({
      edges: async () => [
        hole(universe.gateNeighbours(C.z19)[0]!),
        hole(universe.gateNeighbours(S.hek)[0]!),
        {
          a: C.z19,
          b: universe.gateNeighbours(S.rens)[0]!,
          via: 'bridge',
          connectionId: null,
          origin: 'ansiblex',
          state,
        },
      ],
    });
    router.invalidate(dd.id);

    // Stargates only, on the same universe data, with nothing of the map.
    const gates = new RouteGraph(router.base);
    const gateJumps = (from: number, to: number) => {
      const steps = findRoute(gates, from, to, policyFor('shortest'));
      return steps ? steps.length - 1 : null;
    };
    expect(gateJumps(C.z19, S.rens)).toBe(27);
    expect(gateJumps(C.z19, S.hek)).toBe(24);
    expect(gateJumps(C.gyng, S.rens)).toBe(2);
    expect(gateJumps(C.z19, cj6mt)).toBe(18);

    const exits = new Map(
      (await queries.exits(bob, dd.id, { mode: 'shortest' })).exits.map((e) => [e.name, e]),
    );
    const z19 = exits.get('Z19-B8')!;
    const gyng = exits.get('Gyng')!;
    // Over the bridge: Z19-B8, the gate next to Rens, Rens. Hek over the bridge and on by gates
    // (7), not 4 through the Thera holes next to Z19-B8 and Hek.
    expect(z19.nearest).toMatchObject({ name: 'Rens', jumps: 2 });
    expect(z19.hubs.find((h) => h.name === 'Hek')!.jumps).toBe(7);
    expect(gyng.nearest).toMatchObject({ name: 'Rens', jumps: 2 });
    // Every exit, every hub: what a route from that exit over stargates and bridges says, with the
    // chain and EVE-Scout's holes left out.
    const own = async (from: number, to: number) =>
      (
        await queries.route(bob, dd.id, {
          from,
          to,
          mode: 'shortest',
          chain: false,
          thera: false,
          bridges: true,
        })
      ).jumps;
    for (const exit of exits.values()) {
      if (exit.kind !== 'connected') continue;
      for (const hub of exit.hubs)
        expect(hub.jumps, `${exit.name} > ${hub.name}`).toBe(
          await own(exit.solarSystemId, hub.solarSystemId),
        );
    }
    // The map-wide exits (snapshots, public views, the MCP) too.
    const shared = (await queries.sharedExits(dd.id)).find((e) => e.solarSystemId === C.z19)!;
    expect(shared.nearest).toMatchObject({ name: 'Rens', jumps: 2 });
    expect(shared.hubs.find((h) => h.name === 'Hek')!.jumps).toBe(7);

    // The Routes widget from a selected system still goes through the chain: that is its job.
    const widget = await queries.hubRoutes(bob, dd.id, {
      from: C.z19,
      hubs: 'map',
      mode: 'shortest',
      thera: false,
      bridges: false,
    });
    expect(widget.routes.find((r) => r.solarSystemId === S.rens)!.jumps).toBe(6);
    // From Gyng the widget counts what the stargates count: the chain is no shorter there.
    const fromGyng = await queries.hubRoutes(bob, dd.id, {
      from: C.gyng,
      hubs: 'map',
      mode: 'shortest',
      thera: false,
      bridges: false,
    });
    const at = (id: number) => fromGyng.routes.find((r) => r.solarSystemId === id)!;
    expect([at(S.rens).jumps, at(S.hek).jumps]).toEqual([2, 4]);
    expect(at(S.rens).steps.every((s) => s.via !== 'wormhole')).toBe(true);
    // The pinned systems under exits and the Exits tab ask a route stargates only (`chain`,
    // `thera` and `bridges` off); without that a route keeps the chain.
    const through = await queries.route(bob, dd.id, {
      from: C.z19,
      to: S.rens,
      mode: 'shortest',
      thera: false,
      bridges: false,
    });
    expect(through.steps.map((s) => s.name)).toEqual([
      'Z19-B8',
      'J164751',
      'J154642',
      'J132048',
      'Gyng',
      expect.any(String) as string,
      'Rens',
    ]);
    const byGates = await queries.route(bob, dd.id, {
      from: C.z19,
      to: S.rens,
      mode: 'shortest',
      chain: false,
      thera: false,
      bridges: false,
    });
    expect(byGates.jumps).toBe(27);
    expect(byGates.steps.every((s) => s.via === 'gate' || s.via === 'start')).toBe(true);
  });

  it("routes a pilot over their own alliance's bridges and ownerless ones, never another alliance's", async () => {
    const idOf = (name: string) => [...universe.systems()].find((s) => s.name === name)!.id;
    const pair = (x: string, y: string) => [idOf(x), idOf(y)].sort((p, q) => p - q) as [number, number];
    const OURS = 99000001;
    const THEIRS = 99000002;
    const own = pair('1DQ1-A', '4O-239');
    const foreign = pair('UALX-3', '8WA-Z6');
    const pasted = pair('T5ZI-S', 'PR-8CA');
    const repo = new KyselyBridgeRepository(t.db);
    let next = 0;
    const save = (p: [number, number], owner: { corporation: number; alliance: number } | null) =>
      repo.upsert(
        [
          {
            mapId: map.id,
            a: p[0],
            b: p[1],
            dangerous: false,
            source: owner ? 'esi' : 'paste',
            structureId: null,
            structureName: null,
            ownerCorporationId: owner?.corporation ?? null,
            ownerAllianceId: owner?.alliance ?? null,
          },
        ],
        { id: () => `bridge-${++next}`, now: 1, keepDangerous: true },
      );
    await save(own, { corporation: 98000001, alliance: OURS });
    await save(foreign, { corporation: 98000002, alliance: THEIRS });
    await save(pasted, null);
    expect((await repo.list(map.id)).map((b) => [b.source, b.ownerAllianceId]).sort()).toEqual([
      ['esi', OURS],
      ['esi', THEIRS],
      ['paste', null],
    ]);

    const bridged = new Router({ universe, chains: new MappingChainSource(env.ports) });
    bridged.addEdgeSource(new BridgeEdgeSource(repo));
    const routes = new RouteQueries({
      router: bridged,
      universe,
      hubs: new KyselyHubRepository(t.db),
      pilots,
      access: env.access,
      // Alice's main flies for us; her alt 9002 for them; Bob has no character.
      alliances: {
        pilotOf: async (accountId, characterId) =>
          accountId === 'alice' ? { allianceId: characterId === 9002 ? THEIRS : OURS } : null,
      },
    });
    const jumps = async (
      who: typeof alice,
      p: [number, number],
      mode: { mode: RouteMode; characterId?: number; securityStatus?: number } = { mode: 'shortest' },
    ) => (await routes.route(who, map.id, { from: p[0], to: p[1], ...mode })).jumps;

    for (const mode of [
      { mode: 'shortest' as const },
      { mode: 'safer' as const },
      { mode: 'pilot' as const, characterId: 9001, securityStatus: 0 },
    ]) {
      expect(await jumps(alice, own, mode), mode.mode).toBe(1);
      expect(await jumps(alice, foreign, mode), mode.mode).toBeGreaterThan(1);
      expect(await jumps(alice, pasted, mode), mode.mode).toBe(1);
    }
    // The alt in the other alliance takes theirs, not ours.
    const alt = { mode: 'pilot' as const, characterId: 9002, securityStatus: 0 };
    expect(await jumps(alice, own, alt)).toBeGreaterThan(1);
    expect(await jumps(alice, foreign, alt)).toBe(1);
    expect(await jumps(alice, pasted, alt)).toBe(1);
    // No pilot known: every bridge, as before.
    expect(await jumps(bob, foreign)).toBe(1);
    // None of the pairs is a stargate apart.
    for (const p of [own, foreign, pasted]) {
      expect(
        (await routes.route(bob, map.id, { from: p[0], to: p[1], mode: 'shortest', bridges: false })).jumps,
      ).toBeGreaterThan(1);
    }

    // Hub routes judge the bridges by the pilot, and so do an exit's hubs (by the main).
    await hubs.setMapHubs(alice, map.id, [own[1], foreign[1]]);
    const toHubs = async (from: number) =>
      new Map(
        (await routes.hubRoutes(alice, map.id, { from, hubs: 'map', mode: 'shortest' })).routes.map((r) => [
          r.solarSystemId,
          r.jumps,
        ]),
      );
    expect((await toHubs(own[0])).get(own[1])).toBe(1);
    expect((await toHubs(foreign[0])).get(foreign[1])).toBeGreaterThan(1);
    await systems.add(alice, map.id, { solarSystemId: own[0] });
    await connections.add(alice, map.id, { source: S.home, target: own[0] });
    bridged.invalidate(map.id);
    const exit = (await routes.exits(alice, map.id, { mode: 'shortest' })).exits.find(
      (e) => e.solarSystemId === own[0],
    )!;
    const byGates = (
      await routes.route(bob, map.id, { from: own[0], to: own[1], mode: 'shortest', bridges: false })
    ).jumps;
    expect(byGates).toBeGreaterThan(1);
    expect(exit.hubs.find((h) => h.solarSystemId === own[1])!.jumps).toBe(1);
    // The route options of the query change nothing: the main's alliance decides.
    const altExit = (
      await routes.exits(alice, map.id, { mode: 'pilot', characterId: 9002, securityStatus: 0 })
    ).exits.find((e) => e.solarSystemId === own[0])!;
    expect(altExit.hubs.find((h) => h.solarSystemId === own[1])!.jumps).toBe(1);
    // Bob flies for nobody known: every bridge of the map, as the map-wide exits.
    const bobExit = (await routes.exits(bob, map.id, { mode: 'shortest' })).exits.find(
      (e) => e.solarSystemId === own[0],
    )!;
    expect(bobExit.hubs.find((h) => h.solarSystemId === own[1])!.jumps).toBe(1);
  });

  it('hides routes from people who cannot see the map', async () => {
    await expect(
      queries.route(account('eve'), map.id, { from: S.tama, to: S.jita, mode: 'shortest' }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(queries.exits(account('eve'), map.id, { mode: 'shortest' })).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});
