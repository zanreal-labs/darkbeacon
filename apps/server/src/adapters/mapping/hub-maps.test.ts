import { beforeEach, expect, it } from 'vitest';
import { OPEN_MAP_OWNER } from '@darkbeacon/core';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { TheraConnectionDto } from '@darkbeacon/shared';
import {
  ChainImportUseCases,
  EVE_SCOUT_ACTOR,
  HubMapUseCases,
  MapUseCases,
  POCHVEN_ACTOR,
  POCHVEN_SYSTEMS,
  POCHVEN_UNIT,
} from '@darkbeacon/mapping';
import { loadUniverseData } from '@darkbeacon/sde';
import { fixtureUniverse, mappingTestPorts, SYSTEMS } from './testing.js';

const THERA = 31000005;
const TURNUR = 30002086;
const HOUR = 3_600_000;

const HUBS = [
  {
    id: THERA,
    name: 'Thera',
    regionId: 11000001,
    constellationId: 21000001,
    security: -0.99,
    whClass: 12,
    gates: [],
  },
  {
    id: TURNUR,
    name: 'Turnur',
    regionId: 10000002,
    constellationId: 20000020,
    security: 0.1,
    whClass: 8,
    gates: [],
  },
];

describeEachDialect('hub maps', (t) => {
  let env: ReturnType<typeof mappingTestPorts>;
  let hubs: HubMapUseCases;

  const hole = (over: Partial<TheraConnectionDto> & Pick<TheraConnectionDto, 'id' | 'solarSystemId'>) =>
    ({
      hub: 'thera',
      hubSystemId: THERA,
      name: String(over.solarSystemId),
      security: -0.99,
      regionName: 'A-R00001',
      whType: 'Q063',
      whExitsOutward: true,
      maxShipSize: 'large',
      hubSignature: 'ABC-123',
      signature: 'DEF-456',
      remainingHours: 10,
      expiresAt: env.clock.now() + 10 * HOUR,
      ...over,
    }) satisfies TheraConnectionDto;

  beforeEach(async () => {
    env = mappingTestPorts(t.db);
    env.ports.universe = fixtureUniverse({}, HUBS);
    hubs = new HubMapUseCases(env.ports);
    for (const mapId of (await hubs.ensure()).values()) env.access.grant(EVE_SCOUT_ACTOR.id, mapId, 'admin');
  });

  it('keeps one map per hub, made once, which no one can trash or hand over', async () => {
    const ids = await hubs.ensure();
    expect([...ids.keys()]).toEqual(['thera', 'turnur']);
    expect(await hubs.ensure()).toEqual(ids);
    const thera = await env.ports.maps.findById(ids.get('thera')!);
    expect(thera).toMatchObject({
      name: 'Thera',
      slug: 'thera',
      kind: 'hub',
      ownerAccountId: OPEN_MAP_OWNER,
    });
    await expect(new MapUseCases(env.ports).remove(EVE_SCOUT_ACTOR, thera!.id)).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('shows the holes EVE-Scout lists, and takes away the ones it no longer does', async () => {
    const [thera] = await hubs.sync([
      hole({ id: '1', solarSystemId: SYSTEMS.c2 }),
      hole({ id: '2', solarSystemId: SYSTEMS.c5, hubSignature: 'GHI-111', signature: 'JKL-222' }),
      hole({ id: '3', solarSystemId: SYSTEMS.jita, hub: 'turnur', hubSystemId: TURNUR }),
    ]);
    const mapId = thera!.mapId;
    expect(thera!.changed).toBeGreaterThan(0);

    const visible = async (id: string) =>
      (await env.ports.systems.list(id))
        .filter((s) => s.visible)
        .map((s) => s.solarSystemId)
        .sort();
    expect(await visible(mapId)).toEqual([SYSTEMS.c2, SYSTEMS.c5, THERA].sort());
    const connections = await env.ports.connections.list(mapId);
    expect(connections).toHaveLength(2);
    expect(connections.every((c) => c.type === 'wormhole' && c.shipSize === 'large')).toBe(true);
    const signatures = await env.ports.signatures.listForMap(mapId);
    expect(signatures.map((s) => [s.solarSystemId, s.eveId, s.type]).sort()).toEqual(
      [
        [THERA, 'ABC-123', 'Q063'],
        [SYSTEMS.c2, 'DEF-456', 'K162'],
        [THERA, 'GHI-111', 'Q063'],
        [SYSTEMS.c5, 'JKL-222', 'K162'],
      ].sort(),
    );
    expect(signatures.every((s) => s.connectionId !== null)).toBe(true);
    const turnur = (await hubs.ensure()).get('turnur')!;
    expect(await visible(turnur)).toEqual([SYSTEMS.jita, TURNUR].sort());

    // The same list again changes nothing.
    expect(
      (
        await hubs.sync([
          hole({ id: '1', solarSystemId: SYSTEMS.c2 }),
          hole({ id: '2', solarSystemId: SYSTEMS.c5, hubSignature: 'GHI-111', signature: 'JKL-222' }),
          hole({ id: '3', solarSystemId: SYSTEMS.jita, hub: 'turnur', hubSystemId: TURNUR }),
        ])
      )[0]!.changed,
    ).toBe(0);

    // C5's hole closed, C2's is end of life now.
    await hubs.sync([
      hole({ id: '1', solarSystemId: SYSTEMS.c2, remainingHours: 2, expiresAt: env.clock.now() + 2 * HOUR }),
    ]);
    expect(await visible(mapId)).toEqual([SYSTEMS.c2, THERA].sort());
    const [left] = await env.ports.connections.list(mapId);
    expect(left).toMatchObject({ timeStatus: 'eol' });
    expect((await env.ports.signatures.listForMap(mapId)).map((s) => s.eveId).sort()).toEqual([
      'ABC-123',
      'DEF-456',
    ]);
    // Turnur's hole left the feed too.
    expect(await visible(turnur)).toEqual([TURNUR]);
  });

  it('keeps the whole of Pochven, joined by its stargates, as the in-game map draws it', async () => {
    const pochven = loadUniverseData().systems.filter((s) => s.whClass === 25);
    expect(POCHVEN_SYSTEMS.map(([id]) => id).sort()).toEqual(pochven.map((s) => s.id).sort());
    env.ports.universe = fixtureUniverse({}, [...HUBS, ...pochven]);
    // The map grants the system its role once it exists.
    env.ports.access = { roleOf: async () => 'admin', mapsFor: async () => [] };
    const mapId = await hubs.ensurePochven();

    const spots = async () =>
      new Map((await env.ports.systems.list(mapId)).map((s) => [s.solarSystemId, s.position]));
    const drawn = new Map(
      POCHVEN_SYSTEMS.map(([id, x, y]) => [id, { x: x * POCHVEN_UNIT, y: y * POCHVEN_UNIT }]),
    );
    expect(await spots()).toEqual(drawn);
    const connections = await env.ports.connections.list(mapId);
    expect(connections).toHaveLength(pochven.reduce((n, s) => n + s.gates.length, 0) / 2);
    expect(connections.every((c) => c.type === 'gate')).toBe(true);

    // Again: the same map, nothing written, nothing laid out anew.
    const before = (await env.ports.maps.findById(mapId))!;
    expect(await hubs.ensurePochven()).toBe(mapId);
    expect(before).toMatchObject({ slug: 'pochven', kind: 'hub', ownerAccountId: OPEN_MAP_OWNER });
    const again = await new ChainImportUseCases(env.ports).putSystem(POCHVEN_ACTOR, mapId, 30001372, {
      visible: true,
    });
    expect(again.outcome).toBe('unchanged');
    expect(await spots()).toEqual(drawn);
  });
});
