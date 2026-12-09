import { describe, expect, it } from 'vitest';
import type { CharacterLocationDto, ConnectionDto, SignatureDto, TheraDto } from '@darkbeacon/shared';
import {
  chainChange,
  changeText,
  fleetFromParam,
  fleetParam,
  holeWarning,
  hopOf,
  hopText,
  leaveText,
  livePilot,
  progressOn,
  stepText,
} from './live';
import type { TravelLeg, TravelSystem } from './travel';

const sys = (id: number, name: string): TravelSystem => ({
  id,
  name,
  security: id >= 31_000_000 ? -1 : 0.3,
  region: 'Somewhere',
  whClass: null,
  classLabel: null,
});
const AMAMAKE = sys(30002537, 'Amamake');
const HOME = sys(31002531, 'J014348');
const NOUR = sys(30001376, 'Nourvukaiken');
const TAMA = sys(30002813, 'Tama');
const THERA = sys(31000005, 'Thera');

const leg = (from: TravelSystem, to: TravelSystem, extra: Partial<TravelLeg> = {}): TravelLeg => ({
  kind: 'wormhole',
  from,
  to,
  stop: false,
  ...extra,
});
const ROUTE = [
  leg(AMAMAKE, HOME, { connectionId: 'u210' }),
  leg(HOME, NOUR, { connectionId: 'd845' }),
  leg(NOUR, TAMA, { kind: 'gate' }),
];

const signature = (solarSystemId: number, eveId: string, type: string | null, connectionId: string) =>
  ({ solarSystemId, eveId, type, connectionId }) as SignatureDto;
const connection = (id: string, extra: Partial<ConnectionDto> = {}) =>
  ({ id, timeStatus: 'normal', massStatus: 'fresh', ...extra }) as ConnectionDto;

describe('live routes', () => {
  it('finds where the pilot is on the legs ahead, or that they left them', () => {
    expect(progressOn(ROUTE, AMAMAKE.id)).toBe(0);
    expect(progressOn(ROUTE, HOME.id)).toBe(1);
    // Two jumps between two reads of the place still count as on the route.
    expect(progressOn(ROUTE, TAMA.id)).toBe(3);
    expect(progressOn(ROUTE, 30000142)).toBeNull();
    expect(progressOn([], AMAMAKE.id)).toBeNull();
  });

  it('names the signature of a map hole on this side, K162 when the far side has the type', () => {
    const sigs = [
      signature(AMAMAKE.id, 'ULX-210', null, 'u210'),
      signature(HOME.id, 'HOM-210', 'U210', 'u210'),
      signature(HOME.id, 'DKR-845', 'D845', 'd845'),
    ];
    const out = hopOf(ROUTE[0]!, sigs, null);
    expect(out).toEqual({ signature: 'ULX-210', type: 'K162' });
    expect(hopText(out)).toBe('ULX-210, K162');
    expect(stepText(ROUTE[1]!, hopOf(ROUTE[1]!, sigs, null))).toBe('Warp to DKR-845, D845');
    // A gate is taken by its destination, never a signature.
    expect(hopOf(ROUTE[2]!, sigs, null)).toBeNull();
    expect(leaveText(ROUTE[2]!, null)).toBe('Gate to Tama');
    expect(stepText(ROUTE[2]!, null)).toBe('Take the gate to Tama');
    // Nobody wrote the signature down: the hole by where it goes.
    expect(leaveText(ROUTE[0]!, hopOf(ROUTE[0]!, [], null))).toBe('Hole to J014348, no signature');
    expect(stepText(ROUTE[0]!, hopOf(ROUTE[0]!, [], null))).toBe('Find the hole to J014348');
  });

  it("names a Thera hole by EVE-Scout's signature on this side, the type when it says which side", () => {
    const hole = {
      id: 'es1',
      hubSystemId: THERA.id,
      solarSystemId: NOUR.id,
      hubSignature: 'THR-001',
      signature: 'NOU-002',
      whType: 'Q063',
      maxShipSize: 'large',
      remainingHours: 10,
      expiresAt: null,
      updatedAt: null,
    };
    const into = leg(NOUR, THERA, { kind: 'thera', hole });
    const outOf = leg(THERA, NOUR, { kind: 'thera', hole });
    const feed = (whExitsOutward: boolean | null) =>
      ({ connections: [{ id: 'es1', whExitsOutward }], fetchedAt: 0 }) as unknown as TheraDto;
    // The type's hole opens on Thera's side: the far side sees a K162.
    expect(hopOf(into, null, feed(true))).toEqual({ signature: 'NOU-002', type: 'K162' });
    expect(hopOf(outOf, null, feed(true))).toEqual({ signature: 'THR-001', type: 'Q063' });
    expect(hopOf(into, null, feed(false))).toEqual({ signature: 'NOU-002', type: 'Q063' });
    expect(hopOf(into, null, feed(null))).toEqual({ signature: 'NOU-002', type: null });
    expect(hopText(hopOf(into, null, null))).toBe('NOU-002');
  });

  it('notices a hole ahead that closed, went end of life or critical, nothing else', () => {
    const before = [connection('u210'), connection('d845')];
    expect(chainChange(ROUTE, before, before)).toBeNull();
    expect(chainChange(ROUTE, before, [connection('u210')])).toMatchObject({ what: 'closed', leg: ROUTE[1] });
    expect(
      chainChange(ROUTE, before, [connection('u210'), connection('d845', { timeStatus: 'eol' })]),
    ).toMatchObject({ what: 'eol' });
    expect(
      chainChange(ROUTE, before, [connection('u210', { massStatus: 'critical' }), connection('d845')]),
    ).toMatchObject({ what: 'critical', leg: ROUTE[0] });
    // A hole the map never had (it came after) or one behind the pilot says nothing.
    expect(chainChange(ROUTE.slice(2), before, [])).toBeNull();
    const change = chainChange(ROUTE, before, [connection('u210')])!;
    expect(changeText(change, (_id, name) => `${name} (WH1)`)).toBe(
      'The hole to Nourvukaiken (WH1) closed. Route planned again.',
    );
    expect(holeWarning(ROUTE[1]!, [connection('d845', { timeStatus: 'eol' })])).toBe('EOL');
    expect(holeWarning(ROUTE[1]!, [connection('d845', { massStatus: 'critical', timeStatus: 'eol' })])).toBe(
      'Critical',
    );
    expect(holeWarning(ROUTE[2]!, [])).toBeNull();
  });

  it('follows the character the map follows, else one online, never one untracked', () => {
    const c = (characterId: number, extra: Partial<CharacterLocationDto> = {}): CharacterLocationDto => ({
      characterId,
      solarSystemId: HOME.id,
      shipTypeId: null,
      shipName: null,
      online: true,
      docked: false,
      updatedAt: 0,
      trackedOn: ['m1'],
      ...extra,
    });
    const all = [c(1, { online: false }), c(2), c(3, { trackedOn: [] }), c(4, { solarSystemId: null })];
    expect(livePilot(all, null)?.characterId).toBe(2);
    expect(livePilot(all, 2)?.characterId).toBe(2);
    // The followed one offline: one online wins; nobody online, the followed one.
    expect(livePilot(all, 1)?.characterId).toBe(2);
    expect(livePilot([c(1, { online: false }), c(5, { online: false })], 5)?.characterId).toBe(5);
    expect(livePilot([c(3, { trackedOn: [] })], null)).toBeNull();
  });

  it('writes the fleet into the address by its biggest hull', () => {
    expect(fleetParam('small')).toBeNull();
    expect(fleetParam('large')).toBe('battleship');
    expect(fleetFromParam('cruiser')).toBe('medium');
    expect(fleetFromParam('battleship')).toBe('large');
    expect(fleetFromParam('titan')).toBeNull();
  });
});
