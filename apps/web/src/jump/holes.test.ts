import { describe, expect, it } from 'vitest';
import type { RouteDto, RouteStepDto, TheraConnectionDto, TheraDto } from '@darkbeacon/shared';
import { holesFor, hoursLeft, routeSummary, shipSizeLabel } from './holes';
import { THERA, TURNUR } from './travel';

const hole = (over: Partial<TheraConnectionDto>): TheraConnectionDto => ({
  id: 'h',
  hub: 'turnur',
  hubSystemId: TURNUR,
  solarSystemId: 30002053,
  name: 'Hek',
  security: 0.5,
  regionName: 'Metropolis',
  whType: 'Q063',
  maxShipSize: 'large',
  hubSignature: 'ABC-123',
  signature: 'XYZ-789',
  remainingHours: 14.6,
  expiresAt: null,
  updatedAt: null,
  ...over,
});

const step = (id: number, name: string, over: Partial<RouteStepDto> = {}): RouteStepDto => ({
  solarSystemId: id,
  name,
  security: 0.5,
  whClass: null,
  classLabel: null,
  via: 'gate',
  connectionId: null,
  ...over,
});

describe('holesFor', () => {
  const feed: TheraDto = {
    fetchedAt: 1,
    connections: [
      hole({ id: '1', name: 'Rens', regionName: 'Heimatar', solarSystemId: 30002510 }),
      hole({ id: '2', name: 'Hek', regionName: 'Metropolis' }),
      hole({
        id: '3',
        hub: 'thera',
        hubSystemId: THERA,
        name: 'Amarr',
        regionName: 'Domain',
        solarSystemId: 30002187,
      }),
    ],
  };

  it("lists every hole of Turnur on Turnur's card, by region", () => {
    expect(holesFor(feed, TURNUR).map((h) => h.name)).toEqual(['Rens', 'Hek']);
  });

  it('lists the holes coming out in a system', () => {
    expect(holesFor(feed, 30002187).map((h) => h.id)).toEqual(['3']);
    expect(holesFor(feed, 30000142)).toEqual([]);
    expect(holesFor(undefined, TURNUR)).toEqual([]);
  });
});

describe('labels', () => {
  it("names EVE-Scout's sizes and the time left", () => {
    expect(shipSizeLabel('xlarge')).toBe('Freighter');
    expect(shipSizeLabel(null)).toBeNull();
    expect(hoursLeft({ remainingHours: 14.6 })).toBe('14 h left');
    expect(hoursLeft({ remainingHours: 0.4 })).toBe('24 min left');
    expect(hoursLeft({ remainingHours: null })).toBeNull();
  });
});

describe('routeSummary', () => {
  const route = (steps: RouteStepDto[], jumps: number | null = steps.length - 1): RouteDto => ({
    from: steps[0]!.solarSystemId,
    to: steps[steps.length - 1]!.solarSystemId,
    mode: 'shortest',
    jumps,
    steps,
    securityStatus: null,
  });

  it('gives the jumps and the first Turnur hole taken, from the side entered', () => {
    const h = hole({});
    const summary = routeSummary(
      route([
        step(30000142, 'Jita', { via: 'start' }),
        step(30002053, 'Hek'),
        step(TURNUR, 'Turnur', { edge: 'eve-scout', hole: { ...h, updatedAt: null } }),
      ]),
    );
    expect(summary).toMatchObject({ jumps: 2, holes: 1, hole: { hub: 'turnur', from: 'Hek', to: 'Turnur' } });
  });

  it('says nothing of a way that does not exist', () => {
    expect(routeSummary(route([step(1, 'A', { via: 'start' })], null))).toBeNull();
  });

  it('counts the chain wormholes with no hole of EVE-Scout', () => {
    const summary = routeSummary(
      route([step(1, 'A', { via: 'start' }), step(2, 'B', { via: 'wormhole' }), step(3, 'C')]),
    );
    expect(summary).toEqual({ jumps: 2, holes: 1, hole: null });
  });
});
