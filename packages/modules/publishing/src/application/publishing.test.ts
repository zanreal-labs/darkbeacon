import { describe, expect, it } from 'vitest';
import type { DomainEvent } from '@darkbeacon/core';
import type { MapExitDto, SystemIntelDto } from '@darkbeacon/shared';
import { MapPublishing, type MapPublishingDeps, type PublicAccess } from './publishing.js';

const OWN = 31000399;
const SHARED = 31000220;

const exit = (solarSystemId: number): MapExitDto =>
  ({
    kind: 'connected',
    solarSystemId,
    name: String(solarSystemId),
    security: 0.5,
    whClass: 7,
    classLabel: 'HS',
    connectionId: 'c1',
    chainSystemId: OWN,
    statics: [],
    nearest: null,
    hubs: [],
  }) as unknown as MapExitDto;

/** Publishing over a merged map whose own chain is one system (`OWN`); the rest came in through shares. */
const publishing = () =>
  new MapPublishing({
    own: {
      systems: async () => new Set([OWN]),
      exits: async () => [exit(OWN)],
    },
  } as unknown as MapPublishingDeps);

const access: PublicAccess = {
  share: {
    mapId: 'm',
    enabled: true,
    token: 't'.repeat(32),
    slug: null,
    scopes: ['topology', 'connectionStatus'],
    noindex: true,
    mcpMode: 'authenticated',
    updatedAt: 0,
    updatedBy: null,
  },
  actor: { kind: 'public', id: 'm', mapId: 'm' },
  scopes: new Set(['topology', 'connectionStatus']),
};

const event = (type: string, data: unknown): DomainEvent => ({
  id: 'e',
  seq: 3,
  stream: 'map:m',
  type,
  occurredAt: 1,
  actor: { kind: 'system', id: 'intel' },
  data,
  v: 1,
});

describe('public views of a merged map', () => {
  it('passes killmails of its own systems only', async () => {
    const p = publishing();
    expect(
      await p.project(access, event('kill.reported', { id: 1, solarSystemId: OWN }), 'public:t'),
    ).toMatchObject({
      data: { solarSystemId: OWN },
    });
    expect(
      await p.project(access, event('kill.reported', { id: 2, solarSystemId: SHARED }), 'public:t'),
    ).toBeNull();
  });

  it('sends the exits of its own chain, whatever the members got', async () => {
    const shown = await publishing().project(
      access,
      event('routes.exits_changed', { exits: [exit(OWN), exit(SHARED)] }),
      'public:t',
    );
    expect((shown!.data as { exits: MapExitDto[] }).exits.map((e) => e.solarSystemId)).toEqual([OWN]);
  });

  it('narrows pushed intel to its own systems', async () => {
    const intel = (solarSystemId: number) => ({ solarSystemId }) as unknown as SystemIntelDto;
    const p = publishing();
    expect(await p.projectIntel(access, [intel(SHARED)])).toBeNull();
    expect(await p.projectIntel(access, [intel(OWN), intel(SHARED)])).toEqual([intel(OWN)]);
  });
});
