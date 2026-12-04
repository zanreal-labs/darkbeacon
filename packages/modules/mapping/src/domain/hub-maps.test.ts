import { describe, expect, it } from 'vitest';
import type { TheraConnectionDto } from '@darkbeacon/shared';
import { planHubMap } from './hub-maps.js';

const THERA = 31000005;
const TURNUR = 30002086;
const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;

function hole(over: Partial<TheraConnectionDto> & Pick<TheraConnectionDto, 'id' | 'solarSystemId'>) {
  return {
    hub: 'thera',
    hubSystemId: THERA,
    name: `S${over.solarSystemId}`,
    security: 0.5,
    regionName: 'Somewhere',
    whType: 'Q063',
    whExitsOutward: true,
    maxShipSize: 'large',
    hubSignature: 'ABC-123',
    signature: 'DEF-456',
    remainingHours: 10,
    expiresAt: NOW + 10 * HOUR,
    ...over,
  } satisfies TheraConnectionDto;
}

describe('planHubMap', () => {
  it('shows the hub, every system a hole from it leads to, one wormhole to each', () => {
    const plan = planHubMap(THERA, [
      hole({ id: '1', solarSystemId: 2, name: 'Beta', maxShipSize: 'medium' }),
      hole({ id: '2', solarSystemId: 1, name: 'Alpha', hubSignature: 'GHI-111', signature: 'JKL-222' }),
      // Another hole to Beta: the larger ship and the longer life win.
      hole({
        id: '3',
        solarSystemId: 2,
        name: 'Beta',
        maxShipSize: 'xlarge',
        hubSignature: 'MNO-333',
        signature: 'PQR-444',
        remainingHours: 20,
        expiresAt: NOW + 20 * HOUR,
      }),
      // Turnur's holes are not Thera's.
      hole({ id: '4', solarSystemId: 3, hub: 'turnur', hubSystemId: TURNUR }),
    ]);
    expect(plan.systems).toEqual([THERA, 1, 2]);
    expect(plan.connections).toEqual([
      {
        solarSystemId: 1,
        timeStatus: 'normal',
        eolAt: null,
        shipSize: 'large',
        lifetime: { mark: '16h', at: NOW + 10 * HOUR - 16 * HOUR },
      },
      {
        solarSystemId: 2,
        timeStatus: 'normal',
        eolAt: null,
        shipSize: 'xlarge',
        lifetime: { mark: '24h', at: NOW + 20 * HOUR - 24 * HOUR },
      },
    ]);
  });

  it('marks a hole end of life under four hours, from when it went so', () => {
    const [connection] = planHubMap(THERA, [
      hole({ id: '1', solarSystemId: 1, remainingHours: 3, expiresAt: NOW + 3 * HOUR }),
    ]).connections;
    expect(connection).toMatchObject({
      timeStatus: 'eol',
      eolAt: NOW - HOUR,
      lifetime: { mark: '4h', at: NOW - HOUR },
    });
    // No end given: open, no mark.
    expect(
      planHubMap(THERA, [hole({ id: '1', solarSystemId: 1, remainingHours: null, expiresAt: null })])
        .connections[0],
    ).toMatchObject({ timeStatus: 'normal', eolAt: null, lifetime: null });
  });

  it('puts both signatures of a hole, the type on the side it opens and K162 on the other', () => {
    const plan = planHubMap(THERA, [
      hole({ id: '1', solarSystemId: 1, whType: 'Q063', whExitsOutward: true }),
      hole({ id: '2', solarSystemId: 2, whType: 'E587', whExitsOutward: false, hubSignature: 'XYZ-999' }),
      hole({ id: '3', solarSystemId: 3, whExitsOutward: null, hubSignature: 'UVW-888', signature: 'bad' }),
    ]);
    expect(plan.signatures).toEqual([
      { solarSystemId: THERA, eveId: 'ABC-123', type: 'Q063', leadsTo: 1 },
      { solarSystemId: 1, eveId: 'DEF-456', type: 'K162', leadsTo: THERA },
      { solarSystemId: THERA, eveId: 'XYZ-999', type: 'K162', leadsTo: 2 },
      { solarSystemId: 2, eveId: 'DEF-456', type: 'E587', leadsTo: THERA },
      // Not told which way: no type; not a scanner id: left out.
      { solarSystemId: THERA, eveId: 'UVW-888', type: null, leadsTo: 3 },
    ]);
  });

  it('keeps one signature where two holes give the same id', () => {
    const plan = planHubMap(THERA, [
      hole({ id: '1', solarSystemId: 1, signature: 'AAA-111' }),
      hole({ id: '2', solarSystemId: 2, signature: 'BBB-222' }),
    ]);
    expect(plan.signatures.filter((s) => s.solarSystemId === THERA)).toHaveLength(1);
  });
});
