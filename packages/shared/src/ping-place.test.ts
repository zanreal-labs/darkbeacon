import { describe, expect, it } from 'vitest';
import type { ConnectionDto, MapSystemDto } from './dto/mapping.js';
import { pingPlace, type PlaceMap } from './ping-place.js';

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
  31000003: 'J200003',
  31000004: 'J120412',
  30002537: 'Amamake',
  30002545: 'Uedama',
  30000142: 'Jita',
};
// Home > Amamake (no label); Home > J200003 (WH1) > J120412 (WH2); J200003 > Uedama (no label).
// Jita is on the map, linked to nothing.
const map = (over: Partial<PlaceMap> = {}): PlaceMap => ({
  systems: [
    system(31000001, { status: 'home', customName: 'Whatever Bay' }),
    system(30002537),
    system(31000003, { systemLabelIds: ['wh1'] }),
    system(31000004, { systemLabelIds: ['wh2'] }),
    system(30002545),
    system(30000142),
  ],
  connections: [
    link(31000001, 30002537, 1),
    link(31000001, 31000003, 2),
    link(31000003, 31000004, 3),
    link(31000003, 30002545, 4),
  ],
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

  it('names a labelled system in the chain with the labels of the way from home, its own last', () => {
    expect(pingPlace(31000004, map())).toBe('J120412 (WH1 > WH2)');
    expect(pingPlace(31000003, map())).toBe('J200003 (WH1)');
  });

  it('never says an unlabelled system twice: its name, then the way to it only', () => {
    expect(pingPlace(30002545, map())).toBe('Uedama (WH1)');
    expect(pingPlace(30002537, map())).toBe('Amamake');
    // A hop with no label goes by its name; a bookmark label counts as one.
    const bare = map({
      systems: map().systems.map((s) => ({ ...s, systemLabelIds: [] })),
      bookmarkOf: (id) => (id === 31000004 ? 'ABC-123' : null),
    });
    expect(pingPlace(31000004, bare)).toBe('J120412 (J200003 > ABC-123)');
  });

  it('names known space off the chain, or a system no map is known for, by its name alone', () => {
    expect(pingPlace(30000142, map())).toBe('Jita');
    expect(pingPlace(30000144, map(), 'Perimeter')).toBe('Perimeter');
    expect(pingPlace(31000004, null, 'J120412')).toBe('J120412');
  });
});
