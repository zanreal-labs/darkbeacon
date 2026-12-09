import { describe, expect, it } from 'vitest';
import { normalizeSiteCheck, type ConnectionDto, type SiteCheckDto } from '@darkbeacon/shared';
import { homeSystem } from '../mapState';
import {
  CHAIN_LABELS,
  chainConnections,
  chainSignatures,
  chainSystems,
  HARROULE,
  HEK,
  HOME,
  J132048,
  J154642,
  laterSignatures,
  PING,
  SESHALA,
  STORED_CHECK,
  TYB,
} from './chainFixture';
import {
  breakdownText,
  breakdownWorthSaying,
  connectionExpiry,
  isClosed,
  reachFrom,
  runCheck,
  validityBasis,
  validityText,
} from './compute';

/*
 * Site checks on a real chain (see chainFixture): the report was "no gas site within 3 jumps" with
 * two gas sites one hole out of home. The check had been saved as the gas category with "Gas site"
 * as part of the name, which no site's name has.
 */

const HOUR = 3_600_000;
const NOW = 1_000 * HOUR;

const labelName = new Map(CHAIN_LABELS.map((l) => [l.id, l.name]));
/** As the window names a branch out of home: its Labels. */
const nameOf = (id: number) =>
  chainSystems
    .get(id)!
    .systemLabelIds.flatMap((l) => labelName.get(l) ?? [])
    .join(' ') || String(id);

const connectionsById = new Map(chainConnections.map((c) => [c.id, c]));
const home = homeSystem(chainSystems, connectionsById)!.solarSystemId;
const reach = reachFrom(home, chainSystems, chainConnections, () => null);
const check = (extra: Partial<SiteCheckDto>): SiteCheckDto => ({
  id: 'c',
  group: 'gas',
  name: null,
  maxJumps: 3,
  ...extra,
});

describe('the chain as reported', () => {
  it('counts from the map home over every connection, whichever way it was drawn', () => {
    expect(home).toBe(HOME);
    const jumps = (id: number) => reach.get(id)?.jumps;
    expect([TYB, J154642, PING].map(jumps)).toEqual([1, 1, 1]);
    expect([HARROULE, J132048].map(jumps)).toEqual([2, 2]);
    expect([HEK, SESHALA].map(jumps)).toEqual([3, 3]);
    expect(reach.get(J154642)).toMatchObject({ branch: J154642, connections: ['home-wh3'] });
    expect(reach.get(SESHALA)).toMatchObject({
      branch: J154642,
      systems: [HOME, J154642, J132048, SESHALA],
    });
  });

  it('finds both gas sites one hole out with the check as it was stored', () => {
    const result = runCheck(normalizeSiteCheck(STORED_CHECK), reach, chainSignatures);
    expect(result.total).toBe(2);
    expect(result.distances).toEqual([{ jumps: 1, count: 2, branches: [{ branch: J154642, count: 2 }] }]);
    expect(breakdownText(result, nameOf)).toBe('2 at 1 jump via WH3');
    expect(result.systems).toHaveLength(1);
    expect(result.systems[0]).toMatchObject({ solarSystemId: J154642, count: 2 });
    expect([...result.systems[0]!.names].sort()).toEqual([
      'Barren Perimeter Reservoir',
      'Sizeable Perimeter Reservoir',
    ]);
  });

  it('read raw, "Gas site" is a name filter no site answers, and the result says what is there', () => {
    const raw = runCheck(STORED_CHECK, reach, chainSignatures);
    expect(raw).toMatchObject({ total: 0, withoutName: 2 });
  });

  it('counts each category apart, wormholes and home included where they are', () => {
    const count = (extra: Partial<SiteCheckDto>) => runCheck(check(extra), reach, chainSignatures).total;
    expect(count({ group: 'data' })).toBe(5);
    expect(count({ group: 'relic' })).toBe(2);
    expect(count({ group: 'combat' })).toBe(10);
    expect(count({ group: 'ore' })).toBe(0);
    expect(count({ group: 'gas', maxJumps: 0 })).toBe(0);
    const data = runCheck(check({ group: 'data' }), reach, chainSignatures);
    expect(breakdownText(data, nameOf)).toBe('1 in home, 4 at 1 jump via WH3');
  });
});

describe('names', () => {
  const all = [...chainSignatures, ...laterSignatures];
  const result = (extra: Partial<SiteCheckDto>) => runCheck(check(extra), reach, all);

  it('match part of a site name in any case, within the category', () => {
    expect(result({ name: 'perimeter' }).total).toBe(3);
    expect(result({ name: 'Barren' }).systems.map((s) => s.names)).toEqual([['Barren Perimeter Reservoir']]);
    expect(result({ group: 'combat', name: 'stronghold' }).total).toBe(7);
    expect(result({ group: 'combat', name: 'rampant' }).distances).toEqual([
      { jumps: 1, count: 1, branches: [{ branch: J154642, count: 1 }] },
    ]);
    // Another category's site with the name is not counted.
    expect(result({ group: 'relic', name: 'Perimeter' }).total).toBe(1);
  });

  it('a name alone looks at every scanned site, never at wormholes or unscanned signatures', () => {
    expect(result({ group: null, name: 'Frontier' }).total).toBe(13);
    expect(result({ group: null, name: 'Wormhole' }).total).toBe(0);
    expect(result({ group: null, name: 'Unstable' }).total).toBe(0);
  });

  it('a site probed to its group only counts for the category, not for a name', () => {
    const gas = result({});
    expect(gas.total).toBe(4);
    expect(gas.distances.map((d) => [d.jumps, d.count])).toEqual([
      [1, 2],
      [2, 2],
    ]);
    // Names as scanned: the unnamed one has none.
    expect(gas.systems.find((s) => s.solarSystemId === J132048)!.names).toEqual([
      'Minor Perimeter Reservoir',
    ]);
    expect(breakdownText(gas, nameOf)).toBe('2 at 1 jump via WH3, 2 at 2 jumps via WH3');
    expect(result({ name: 'Reservoir' }).total).toBe(3);
  });

  it('breaks a distance down by each hole out of home, most sites first', () => {
    const data = result({ group: 'data' });
    expect(data.distances).toEqual([
      { jumps: 0, count: 1, branches: [] },
      {
        jumps: 1,
        count: 5,
        branches: [
          { branch: J154642, count: 4 },
          { branch: PING, count: 1 },
        ],
      },
    ]);
    expect(breakdownText(data, nameOf)).toBe('1 in home, 5 at 1 jump (4 via WH3, 1 via WH2)');
  });

  it('looks only as far as asked', () => {
    expect(result({ maxJumps: 1 }).total).toBe(2);
    expect(result({ maxJumps: 2 }).total).toBe(4);
    expect(result({ group: 'relic', maxJumps: 0 }).total).toBe(1);
  });

  it('says how many sites of the category are in reach when the name finds none', () => {
    expect(result({ name: 'Vast' })).toMatchObject({ total: 0, withoutName: 4 });
    expect(result({ name: 'Perimeter' })).toMatchObject({ total: 3, withoutName: 4 });
  });
});

describe('the time each way holds', () => {
  const intel = (seen: number, hours: number, type: string | null = null) => ({
    wormholeType: type,
    time: {
      firstSeenAt: seen,
      lifetimeHours: hours,
      lifetimeFrom: type ? ('type' as const) : ('class' as const),
    },
  });
  // Home to WH3 a D845 seen 10 h ago, WH3 to the C2 marked EOL an hour ago, PING's hole not known.
  const known: Record<string, ReturnType<typeof intel>> = {
    'home-wh3': intel(NOW - 10 * HOUR, 16, 'D845'),
    'wh3-c2': intel(NOW - 2 * HOUR, 16),
    'c2-hek': intel(NOW - 20 * HOUR, 24),
  };
  const connections: ConnectionDto[] = chainConnections.map((c) =>
    c.id === 'wh3-c2' ? { ...c, timeStatus: 'eol', eolAt: NOW - HOUR, massStatus: 'critical' } : c,
  );
  const timed = reachFrom(HOME, chainSystems, connections, (c) => connectionExpiry(c, known[c.id]));
  const gas = runCheck(check({}), timed, [...chainSignatures, ...laterSignatures]);
  const at = (id: number) => gas.systems.find((s) => s.solarSystemId === id)!.reach.expiry;

  it('takes the earliest closing on the way, and none when a hole on it is unknown', () => {
    expect(at(J154642)).toMatchObject({ basis: 'lifetime', at: NOW + 6 * HOUR, connectionId: 'home-wh3' });
    expect(at(J132048)).toMatchObject({ basis: 'eol', at: NOW + 3 * HOUR, connectionId: 'wh3-c2' });
    expect(timed.get(PING)!.expiry).toBeNull();
    expect(timed.get(HOME)!.expiry).toBeUndefined();
    // 4-Hek's own hole lives longer than the EOL one before it.
    expect(timed.get(HEK)!.expiry).toMatchObject({ connectionId: 'wh3-c2' });
  });

  it('reads as the hours left, and counts down to closed', () => {
    expect(validityText(at(J154642)!.at, NOW)).toBe('~6h');
    expect(validityText(at(J132048)!.at, NOW)).toBe('~3h');
    expect(validityText(at(J132048)!.at, NOW + 2.5 * HOUR)).toBe('<1h');
    expect(validityText(at(J132048)!.at, NOW + 3 * HOUR)).toBe('closed');
  });

  it('says which hole decides it and why, and a hole at critical mass on the way', () => {
    expect(validityBasis(at(J154642)!, 'WH3', NOW)).toBe(
      'At most 6 h left on this way: the hole into WH3 was first seen 10 h ago and a D845 lives 16 h.',
    );
    expect(validityBasis(at(J132048)!, 'J132048', NOW, ['J132048'])).toBe(
      'At most 3 h left on this way: the hole into J132048 was marked EOL 1 h ago (EOL lasts at most 4 h). ' +
        'Critical mass on the hole into J132048: it may close sooner.',
    );
  });
});

describe('a closed connection on the way', () => {
  // Gas within 3 jumps from home: both gas sites in J154642 (1 jump via WH3), two more in J132048
  // (2 jumps via WH3), behind home's hole into WH3.
  const all = [...chainSignatures, ...laterSignatures];
  const gasFrom = (connections: readonly ConnectionDto[], now = NOW) =>
    runCheck(
      check({}),
      reachFrom(HOME, chainSystems, connections, (c) => connectionExpiry(c, undefined), now),
      all,
    );
  const closing = (patch: Partial<ConnectionDto>) =>
    chainConnections.map((c) => (c.id === 'home-wh3' ? { ...c, ...patch } : c));

  it('counts everything while the way is open', () => {
    expect(gasFrom(chainConnections).total).toBe(4);
  });

  it('marked expired (collapsed): nothing behind it is counted or broken down, and no row says closed', () => {
    const gas = gasFrom(closing({ timeStatus: 'eol', lifetime: { mark: 'expired', at: NOW - 60_000 } }));
    expect(gas.total).toBe(0);
    expect(gas.distances).toEqual([]);
    expect(gas.systems).toEqual([]);
    expect(breakdownText(gas, nameOf)).toBe('');
  });

  it('EOL for more than 4 hours, or past its lifetime: closed, the same as the validity mark says', () => {
    const eol = closing({ timeStatus: 'eol', eolAt: NOW - 4 * HOUR - 1 });
    expect(gasFrom(eol).total).toBe(0);
    const expiry = connectionExpiry(
      eol.find((c) => c.id === 'home-wh3')!,
      undefined,
    )!;
    expect(isClosed(expiry.at, NOW)).toBe(true);
    expect(validityText(expiry.at, NOW)).toBe('closed');

    const old = chainConnections.find((c) => c.id === 'home-wh3')!;
    const lifetime = {
      wormholeType: 'D845',
      time: { firstSeenAt: NOW - 17 * HOUR, lifetimeHours: 16, lifetimeFrom: 'type' as const },
    };
    const pastLife = runCheck(
      check({}),
      reachFrom(
        HOME,
        chainSystems,
        chainConnections,
        (c) => connectionExpiry(c, c.id === old.id ? lifetime : undefined),
        NOW,
      ),
      all,
    );
    expect(pastLife.total).toBe(0);
  });

  it('EOL with time left still counts, until the minute it closes', () => {
    const eol = closing({ timeStatus: 'eol', eolAt: NOW - 3 * HOUR });
    expect(gasFrom(eol).total).toBe(4);
    expect(gasFrom(eol, NOW + HOUR).total).toBe(0);
  });

  it('a closed hole further out cuts off only what is behind it', () => {
    const cut = chainConnections.map((c) =>
      c.id === 'wh3-c2' ? { ...c, lifetime: { mark: 'expired' as const, at: NOW - 1 } } : c,
    );
    const gas = gasFrom(cut);
    expect(gas.total).toBe(2);
    expect(gas.systems.map((s) => s.solarSystemId)).toEqual([J154642]);
    // One distance through one hole: the rows say it all, no breakdown line.
    expect(breakdownWorthSaying(gas)).toBe(false);
    expect(breakdownWorthSaying(gasFrom(chainConnections))).toBe(true);
  });
});
