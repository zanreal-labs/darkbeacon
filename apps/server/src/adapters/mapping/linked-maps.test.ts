import { beforeEach, expect, it } from 'vitest';
import { describeEachDialect } from '@darkbeacon/db/testing';
import { LinkedMapQueries, MapUseCases, SystemUseCases } from '@darkbeacon/mapping';
import { account, mappingTestPorts, SYSTEMS } from './testing.js';

const alice = account('alice');
const bob = account('bob');

describeEachDialect('linked maps', (t) => {
  let env: ReturnType<typeof mappingTestPorts>;
  let maps: MapUseCases;
  let systems: SystemUseCases;

  beforeEach(() => {
    env = mappingTestPorts(t.db);
    maps = new MapUseCases(env.ports);
    systems = new SystemUseCases(env.ports);
  });

  it('names the other maps each system is on, among those the viewer may open', async () => {
    const home = await maps.create(alice, { name: 'Home' });
    const scouts = await maps.create(alice, { name: 'Scouts' });
    const farm = await maps.create(alice, { name: 'Farm' });
    const secret = await maps.create(bob, { name: 'Secret' });
    const merged = await maps.create(alice, { name: 'Merged', kind: 'composite' });
    for (const id of [home.id, scouts.id, farm.id])
      await systems.add(alice, id, { solarSystemId: SYSTEMS.c2 });
    await systems.add(alice, scouts.id, { solarSystemId: SYSTEMS.c5 });
    await systems.update(alice, scouts.id, SYSTEMS.c5, { status: 'home' });
    await systems.add(alice, home.id, { solarSystemId: SYSTEMS.c1 });
    await systems.remove(alice, farm.id, SYSTEMS.c2);
    await systems.add(bob, secret.id, { solarSystemId: SYSTEMS.c2 });

    const linked = new LinkedMapQueries(env.ports, async (id) => (id === merged.id ? [scouts.id] : []));
    const entry = (map: typeof home, homeSystem: number | null = null) => ({
      mapId: map.id,
      slug: map.slug,
      name: map.name,
      home: homeSystem,
    });

    // Hidden systems, maps the viewer may not open and merged maps do not count.
    expect(await linked.shared(alice, home.id)).toEqual([
      { solarSystemId: SYSTEMS.c2, maps: [entry(scouts, SYSTEMS.c5)] },
      { solarSystemId: SYSTEMS.c5, maps: [entry(scouts, SYSTEMS.c5)] },
    ]);
    expect(await linked.shared(alice, scouts.id)).toEqual([
      { solarSystemId: SYSTEMS.c2, maps: [entry(home)] },
      { solarSystemId: SYSTEMS.c1, maps: [entry(home)] },
    ]);
    // A merged map: the maps it shows are on it already.
    expect(await linked.shared(alice, merged.id)).toEqual([
      { solarSystemId: SYSTEMS.c2, maps: [entry(home)] },
      { solarSystemId: SYSTEMS.c1, maps: [entry(home)] },
    ]);
    expect(await linked.elsewhere(alice, home.id, SYSTEMS.c2)).toEqual([entry(scouts, SYSTEMS.c5)]);
    await expect(linked.shared(bob, home.id)).rejects.toMatchObject({ code: 'not_found' });
  });
});
