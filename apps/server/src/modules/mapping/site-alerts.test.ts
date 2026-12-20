import { describe, expect, it, vi } from 'vitest';
import type { DomainEvent } from '@darkbeacon/core';
import type { MappingPorts } from '@darkbeacon/mapping';
import type { Inbox } from '@darkbeacon/notifications';
import { tellSiteAlert } from './site-alerts.js';

const MAP = {
  id: 'm1',
  slug: 'dd',
  deletedAt: null,
  systemLabels: [],
  settings: { scopes: ['wormhole'], siteAlerts: ['Rampant Drone Fabricator'] },
};

const signature = (extra: Record<string, unknown> = {}) => ({
  id: 's1',
  mapId: 'm1',
  solarSystemId: 31000001,
  eveId: 'ABC-123',
  group: 'combat',
  type: null,
  name: 'Rampant Drone Fabricator',
  description: '',
  connectionId: null,
  createdAt: 1,
  updatedAt: 1,
  createdBy: { accountId: 'a1', characterId: 1, name: 'Asha' },
  ...extra,
});

const event = (type: string, data: unknown): DomainEvent =>
  ({
    id: 'e',
    seq: 1,
    stream: 'map:m1',
    type,
    occurredAt: 1,
    actor: { kind: 'account', id: 'a1' },
    data,
    v: 1,
  }) as DomainEvent;

function setUp(map: unknown = MAP) {
  const raiseOnce = vi.fn(async () => null);
  const ports = {
    maps: { findById: async () => map },
    systems: {
      list: async () => [
        {
          solarSystemId: 31000001,
          visible: true,
          status: 'home',
          customName: 'Dziura',
          systemLabelIds: [],
        },
      ],
    },
    connections: { list: async () => [] },
    universe: { getSystem: () => ({ name: 'J100001' }) },
  } as unknown as Pick<MappingPorts, 'maps' | 'systems' | 'connections' | 'universe'>;
  return { raiseOnce, deps: { ports, inbox: { raiseOnce } as unknown as Inbox } };
}

describe('tellSiteAlert', () => {
  it('tells the map once about a site it watches for, by the name the map gives the system', async () => {
    const { raiseOnce, deps } = setUp();
    await tellSiteAlert(event('signature.updated', signature()), deps);
    expect(raiseOnce).toHaveBeenCalledTimes(1);
    const [raised, same] = raiseOnce.mock.calls[0] as unknown as [
      Record<string, unknown>,
      (n: { data: unknown }) => boolean,
    ];
    expect(raised).toMatchObject({
      mapId: 'm1',
      kind: 'site',
      title: 'Rampant Drone Fabricator',
      body: 'ABC-123 in Dziura (Home)',
      author: 'Asha',
      solarSystemId: 31000001,
      data: { signatureId: 's1' },
    });
    expect(same({ data: { signatureId: 's1' } })).toBe(true);
    expect(same({ data: { signatureId: 's2' } })).toBe(false);
  });

  it('says nothing for other sites, wormholes, other events or maps without alerts', async () => {
    const { raiseOnce, deps } = setUp();
    await tellSiteAlert(event('signature.added', signature({ name: 'Forgotten Frontier' })), deps);
    await tellSiteAlert(event('signature.added', signature({ group: 'wormhole' })), deps);
    await tellSiteAlert(event('signature.removed', { id: 's1', solarSystemId: 31000001 }), deps);
    expect(raiseOnce).not.toHaveBeenCalled();
    const none = setUp({ ...MAP, settings: { scopes: ['wormhole'] } });
    await tellSiteAlert(event('signature.added', signature()), none.deps);
    expect(none.raiseOnce).not.toHaveBeenCalled();
  });
});
