// The tests of `packages/shared/src/ping-place.ts` (fix/ping-entry), run against the plugin's copy.
// TODO(ping-entry): delete with place.ts once the plugin imports `pingPlace` from the SDK.
import { describe, expect, it } from 'vitest';
import type { ConnectionDto, MapSystemDto } from '@darkbeacon/plugin-sdk';
import { pingPlace, type PlaceMap } from './place.js';

const system = (solarSystemId: number, over: Partial<MapSystemDto> = {}): MapSystemDto => ({
  mapId: 'm',
  solarSystemId,
  position: { x: 0, y: 0 },
  customName: null,
  temporaryName: null,
  tag: null,
  status: 'unknown',
  description: '',
  labelIds: [],
  systemLabelIds: [],
  customLabel: null,
  locked: false,
  visible: true,
  createdAt: solarSystemId,
  updatedAt: solarSystemId,
  ...over,
});
const link = (source: number, target: number, createdAt: number): ConnectionDto =>
  ({ id: `${source}-${target}`, mapId: 'm', source, target, createdAt }) as ConnectionDto;

const NAMES: Record<number, string> = {
  31000001: 'J100001',
  31000002: 'J164751',
  31000003: 'J200003',
  30000142: 'Jita',
};
const map = (over: Partial<PlaceMap> = {}): PlaceMap => ({
  systems: [
    system(31000001, { status: 'home', customName: 'Whatever Bay' }),
    system(31000003, { systemLabelIds: ['wh1'] }),
    system(31000002, { systemLabelIds: ['wh2'] }),
    system(30000142),
  ],
  // Home > J200003 > J164751; Jita is on the map, linked to nothing.
  connections: [link(31000001, 31000003, 1), link(31000003, 31000002, 2)],
  systemLabels: [
    { id: 'wh1', name: 'WH1' },
    { id: 'wh2', name: 'WH2' },
  ],
  nameOf: (id) => NAMES[id],
  ...over,
});

describe('the place a ping is about', () => {
  it('names home by its name on the map, with (Home)', () => {
    expect(pingPlace(31000001, map())).toBe('Whatever Bay (Home)');
    const plain = map({
      systems: map().systems.map((s) => (s.status === 'home' ? { ...s, customName: null } : s)),
    });
    expect(pingPlace(31000001, plain)).toBe('J100001 (Home)');
  });

  it('names a system in the chain with the way from home in the labels the map shows', () => {
    expect(pingPlace(31000002, map())).toBe('J164751 (WH1 > WH2)');
    expect(pingPlace(31000003, map())).toBe('J200003 (WH1)');
    // Without Labels, the bookmark label the map draws, else the system's own names.
    const bare = map({
      systems: map().systems.map((s) => ({ ...s, systemLabelIds: [] })),
      bookmarkOf: (id) => (id === 31000003 ? 'ABC-123' : null),
    });
    expect(pingPlace(31000002, bare)).toBe('J164751 (ABC-123)');
  });

  it('leaves an unlabelled system out of its own way, and the brackets when nothing is left', () => {
    const exits = map({
      systems: [...map().systems, system(30002537), system(30002768)],
      connections: [...map().connections, link(31000001, 30002537, 3), link(31000003, 30002768, 4)],
      nameOf: (id) => ({ ...NAMES, 30002537: 'Amamake', 30002768: 'Uedama' })[id],
    });
    expect(pingPlace(30002537, exits)).toBe('Amamake');
    expect(pingPlace(30002768, exits)).toBe('Uedama (WH1)');
    expect(pingPlace(31000002, exits)).toBe('J164751 (WH1 > WH2)');
    expect(pingPlace(31000001, exits)).toBe('Whatever Bay (Home)');
  });

  it('names known space off the chain, or a system no map is known for, by its name alone', () => {
    expect(pingPlace(30000142, map())).toBe('Jita');
    expect(pingPlace(30000144, map(), 'Perimeter')).toBe('Perimeter');
    expect(pingPlace(31000002, null, 'J164751')).toBe('J164751');
  });
});
