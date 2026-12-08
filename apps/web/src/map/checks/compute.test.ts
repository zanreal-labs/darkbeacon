import { describe, expect, it } from 'vitest';
import type { ConnectionDto, SiteCheckDto } from '@darkbeacon/shared';
import { connectionFixture, signatureFixture, systemFixture } from '../../test/fixtures';
import {
  breakdownText,
  connectionExpiry,
  matchesCheck,
  reachFrom,
  runCheck,
  validityBasis,
  validityText,
  type Expiry,
} from './compute';

const HOUR = 3_600_000;
const NOW = 100 * HOUR;

// Home with three holes out (WH1, WH2, WH8), WH1 going on to a C5 and a stargate behind WH2.
const HOME = 1;
const WH1 = 11;
const WH2 = 12;
const WH8 = 18;
const DEEP = 21;
const GATED = 22;
const HIDDEN = 23;

const systems = new Map(
  [HOME, WH1, WH2, WH8, DEEP, GATED, HIDDEN].map((id) => [id, systemFixture(id, { visible: id !== HIDDEN })]),
);
const connections: ConnectionDto[] = [
  connectionFixture('h-1', HOME, WH1),
  connectionFixture('h-2', WH2, HOME),
  connectionFixture('h-8', HOME, WH8),
  connectionFixture('1-d', WH1, DEEP),
  connectionFixture('2-g', WH2, GATED, { type: 'gate' }),
  connectionFixture('8-x', WH8, HIDDEN),
];
const names: Record<number, string> = { [WH1]: 'WH1', [WH2]: 'WH2', [WH8]: 'WH8' };

/** Intel as the server gives it: first seen at `seen`, living `hours`. */
const intel = (seen: number, hours: number, type: string | null = null) => ({
  wormholeType: type,
  time: {
    firstSeenAt: seen,
    lifetimeHours: hours,
    lifetimeFrom: type ? ('type' as const) : ('class' as const),
  },
});

const gas = (id: string, system: number, name: string | null = 'Vast Frontier Reservoir') =>
  signatureFixture(id, system, id, { group: 'gas', name });

const check = (extra: Partial<SiteCheckDto> = {}): SiteCheckDto => ({
  id: 'c',
  group: 'gas',
  name: null,
  maxJumps: 2,
  ...extra,
});

describe('reach from home', () => {
  const reach = reachFrom(HOME, systems, connections, () => null);

  it('counts the fewest jumps over every kind of connection, never through hidden systems', () => {
    expect(reach.get(HOME)).toMatchObject({ jumps: 0, branch: null, systems: [HOME], connections: [] });
    expect(reach.get(WH2)).toMatchObject({ jumps: 1, branch: WH2, connections: ['h-2'] });
    expect(reach.get(DEEP)).toMatchObject({ jumps: 2, branch: WH1, systems: [HOME, WH1, DEEP] });
    expect(reach.get(GATED)).toMatchObject({ jumps: 2, branch: WH2, connections: ['h-2', '2-g'] });
    expect(reach.has(HIDDEN)).toBe(false);
  });

  it('reaches nothing without a home, or from a hidden one', () => {
    expect(reachFrom(null, systems, connections, () => null).size).toBe(0);
    expect(reachFrom(HIDDEN, systems, connections, () => null).size).toBe(0);
  });

  it('of two ways as short, takes the one that stays open longer', () => {
    // A second way to DEEP through WH8, whose holes last longer than WH1's.
    const both = [...connections, connectionFixture('8-d', WH8, DEEP)];
    const closes: Record<string, number> = { 'h-1': NOW + 2 * HOUR, 'h-8': NOW + 9 * HOUR };
    const expiry = (c: Pick<ConnectionDto, 'id' | 'type'>): Expiry | null | undefined =>
      c.type !== 'wormhole' ? undefined : { basis: 'eol', at: closes[c.id] ?? NOW + 20 * HOUR, markedAt: 0 };
    const deep = reachFrom(HOME, systems, both, expiry).get(DEEP)!;
    expect(deep.branch).toBe(WH8);
    expect(deep.expiry).toMatchObject({ connectionId: 'h-8', at: NOW + 9 * HOUR });
    // Stargates add no closing time; the way's earliest hole decides.
    expect(reachFrom(HOME, systems, both, expiry).get(GATED)!.expiry).toMatchObject({ connectionId: 'h-2' });
    expect(reachFrom(HOME, systems, both, expiry).get(HOME)!.expiry).toBeUndefined();
  });

  it('knows nothing of a way when one of its holes is unknown', () => {
    const partial = reachFrom(HOME, systems, connections, (c) =>
      c.type !== 'wormhole' ? undefined : c.id === '1-d' ? null : { basis: 'eol', at: NOW, markedAt: 0 },
    );
    expect(partial.get(DEEP)!.expiry).toBeNull();
    expect(partial.get(WH1)!.expiry).toMatchObject({ connectionId: 'h-1' });
  });
});

describe('site checks', () => {
  const reach = reachFrom(HOME, systems, connections, () => null);
  const signatures = [
    gas('a', HOME),
    gas('b', HOME),
    gas('c', HOME, null),
    gas('d', WH1),
    gas('e', WH1),
    gas('f', WH1),
    gas('g', WH1),
    gas('h', WH2),
    gas('i', WH2),
    gas('j', WH2),
    gas('k', WH8),
    gas('l', DEEP),
    gas('m', HIDDEN),
    signatureFixture('r', DEEP, 'RRR-001', { group: 'combat', name: 'Rampant Sotiyo' }),
    signatureFixture('w', WH1, 'WWW-001', { group: 'wormhole', name: 'Rampant hole' }),
  ];

  it('matches by category and part of the name, any case, never wormholes for a name alone', () => {
    const rampant = signatures.find((s) => s.id === 'r')!;
    expect(matchesCheck(rampant, check({ group: 'combat' }))).toBe(true);
    expect(matchesCheck(rampant, check({ group: null, name: 'rampant' }))).toBe(true);
    expect(matchesCheck(rampant, check({ group: 'combat', name: 'Forlorn' }))).toBe(false);
    expect(matchesCheck(rampant, check({ group: 'gas' }))).toBe(false);
    expect(
      matchesCheck(
        signatures.find((s) => s.id === 'w')!,
        check({ group: null, name: 'Rampant' }),
      ),
    ).toBe(false);
  });

  it('counts the sites in reach by distance and by the hole they hang off', () => {
    const result = runCheck(check({ maxJumps: 1 }), reach, signatures);
    expect(result.total).toBe(11);
    expect(result.distances).toEqual([
      { jumps: 0, count: 3, branches: [] },
      {
        jumps: 1,
        count: 8,
        branches: [
          { branch: WH1, count: 4 },
          { branch: WH2, count: 3 },
          { branch: WH8, count: 1 },
        ],
      },
    ]);
    expect(breakdownText(result, (b) => names[b]!)).toBe(
      '3 in home, 8 at 1 jump (4 via WH1, 3 via WH2, 1 via WH8)',
    );
    // Nearest first, then most sites; names as scanned.
    expect(result.systems.map((s) => [s.solarSystemId, s.count])).toEqual([
      [HOME, 3],
      [WH1, 4],
      [WH2, 3],
      [WH8, 1],
    ]);
    expect(result.systems[0]!.names).toHaveLength(2);
  });

  it('looks only as far as the check says, and names a lone branch once', () => {
    expect(runCheck(check({ maxJumps: 0 }), reach, signatures).total).toBe(3);
    const far = runCheck(check({ maxJumps: 2 }), reach, signatures);
    expect(far.total).toBe(12);
    expect(breakdownText(far, (b) => names[b]!)).toBe(
      '3 in home, 8 at 1 jump (4 via WH1, 3 via WH2, 1 via WH8), 1 at 2 jumps via WH1',
    );
    const none = runCheck(check({ group: 'relic' }), reach, signatures);
    expect(none).toMatchObject({ total: 0, distances: [], systems: [] });
    expect(breakdownText(none, String)).toBe('');
  });
});

describe('validity of a way', () => {
  const hole = (extra: Partial<ConnectionDto> = {}) => connectionFixture('x', HOME, WH1, extra);

  it('takes the lifetime since first seen, from the wormhole type or the classes', () => {
    expect(connectionExpiry(hole(), intel(NOW - 10 * HOUR, 16, 'D845'))).toEqual({
      basis: 'lifetime',
      at: NOW + 6 * HOUR,
      lifetimeHours: 16,
      lifetimeFrom: 'type',
      wormholeType: 'D845',
      firstSeenAt: NOW - 10 * HOUR,
    });
    expect(connectionExpiry(hole(), intel(NOW, 24))).toMatchObject({
      lifetimeFrom: 'class',
      at: NOW + 24 * HOUR,
    });
  });

  it('closes sooner when marked EOL or with less time left, whichever leaves least', () => {
    const eol = hole({ timeStatus: 'eol', eolAt: NOW - HOUR });
    expect(connectionExpiry(eol, intel(NOW - 2 * HOUR, 16))).toEqual({
      basis: 'eol',
      at: NOW + 3 * HOUR,
      markedAt: NOW - HOUR,
    });
    // An EOL from before the time was kept counts from the last change.
    expect(connectionExpiry(hole({ timeStatus: 'eol', updatedAt: NOW }), undefined)).toMatchObject({
      at: NOW + 4 * HOUR,
    });
    const marked = hole({ lifetime: { mark: '1h', at: NOW - 30 * 60_000 } });
    expect(connectionExpiry(marked, intel(NOW, 16))).toMatchObject({ basis: 'mark', at: NOW + 30 * 60_000 });
  });

  it('says nothing without data, and nothing of stargates', () => {
    expect(connectionExpiry(hole(), undefined)).toBeNull();
    expect(connectionExpiry(hole({ type: 'gate' }), intel(NOW, 16))).toBeUndefined();
  });

  it('reads as hours with what it is based on', () => {
    expect(validityText(NOW + 6.7 * HOUR, NOW)).toBe('~6h');
    expect(validityText(NOW + 20 * 60_000, NOW)).toBe('<1h');
    expect(validityText(NOW - 1, NOW)).toBe('closed');
    const lifetime = connectionExpiry(hole(), intel(NOW - 10 * HOUR, 16, 'D845'))!;
    expect(validityBasis(lifetime, 'WH1', NOW)).toBe(
      'At most 6 h left on this way: the hole into WH1 was first seen 10 h ago and a D845 lives 16 h.',
    );
    expect(
      validityBasis({ basis: 'eol', at: NOW + 3 * HOUR, markedAt: NOW - HOUR }, 'WH2', NOW, ['WH2']),
    ).toBe(
      'At most 3 h left on this way: the hole into WH2 was marked EOL 1 h ago (EOL lasts at most 4 h). ' +
        'Critical mass on the hole into WH2: it may close sooner.',
    );
    expect(validityBasis(connectionExpiry(hole(), intel(NOW, 24))!, 'WH8', NOW)).toMatch(
      /a hole between these classes lives 24 h/,
    );
  });
});
