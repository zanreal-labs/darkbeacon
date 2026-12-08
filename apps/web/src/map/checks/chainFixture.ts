import type {
  ConnectionDto,
  MapSystemDto,
  SignatureDto,
  SiteCheckDto,
  SystemLabelDto,
  UniverseSystemDto,
} from '@darkbeacon/shared';
import { connectionFixture, signatureFixture, systemFixture } from '../../test/fixtures';

/*
 * A real chain as a map held it when a pilot reported "no gas site within 3 jumps" with two gas
 * sites one hole away, anonymised: the same systems, classes, Labels, connections and signatures
 * (groups and names as the EVE client printed them), no custom names, accounts or ids of the map.
 *
 *   PING (WH2, null-sec) ─ HOME (C3) ─ J154642 (WH3, C3) ─ Harroule (WH-ST, low-sec)
 *                            │                │
 *                    TYB (WH-ST, null-sec)    J132048 (C2) ─ 4-Hek (WH1, high-sec)
 *                                                  └──────── Seshala (WH-ST, low-sec)
 */

export const HOME = 31001269;
export const J154642 = 31000966;
export const J132048 = 31000634;
export const PING = 30003837;
export const TYB = 30000485;
export const HARROULE = 30003793;
export const HEK = 30002529;
export const SESHALA = 30003898;

export const CHAIN_LABELS: readonly SystemLabelDto[] = [
  { id: 'b', name: 'WH1', description: '' },
  { id: 'c', name: 'WH2', description: '' },
  { id: '1', name: 'WH3', description: '' },
  { id: 'a', name: 'WH-ST', description: '' },
];

const system = (id: number, extra: Partial<MapSystemDto> = {}) => systemFixture(id, extra);

export const chainSystems: ReadonlyMap<number, MapSystemDto> = new Map(
  [
    system(HOME, { status: 'home', labelIds: ['home'] }),
    system(J154642, { systemLabelIds: ['1'] }),
    system(J132048),
    system(PING, { systemLabelIds: ['c'] }),
    system(TYB, { systemLabelIds: ['a'] }),
    system(HARROULE, { systemLabelIds: ['a'] }),
    system(HEK, { systemLabelIds: ['b'] }),
    system(SESHALA, { systemLabelIds: ['a'] }),
  ].map((s) => [s.solarSystemId, s]),
);

/** As stored: some drawn out of home, some into it; no signature linked to most of them. */
export const chainConnections: readonly ConnectionDto[] = [
  connectionFixture('home-tyb', HOME, TYB),
  connectionFixture('home-wh3', HOME, J154642),
  connectionFixture('home-ping', HOME, PING),
  connectionFixture('wh3-harroule', J154642, HARROULE),
  connectionFixture('wh3-c2', J154642, J132048),
  connectionFixture('c2-hek', J132048, HEK),
  connectionFixture('c2-seshala', J132048, SESHALA),
];

let n = 0;
const sig = (
  solarSystemId: number,
  eveId: string,
  group: SignatureDto['group'],
  name: string | null,
  extra: Partial<SignatureDto> = {},
) => signatureFixture(`sig-${++n}`, solarSystemId, eveId, { group, name, ...extra });

/** The signatures of home and J154642 as scanned (wormholes not linked to their connections). */
export const chainSignatures: readonly SignatureDto[] = [
  // J154642, one hole out of home: the two gas sites the check missed.
  sig(J154642, 'NTS-581', 'gas', 'Sizeable Perimeter Reservoir'),
  sig(J154642, 'JLO-686', 'gas', 'Barren Perimeter Reservoir'),
  sig(J154642, 'GPU-932', 'data', 'Unsecured Frontier Receiver'),
  sig(J154642, 'PUH-965', 'data', 'Unsecured Frontier Database'),
  sig(J154642, 'QWV-280', 'data', 'Unsecured Frontier Database'),
  sig(J154642, 'STV-320', 'data', 'Unsecured Frontier Database'),
  sig(J154642, 'IPC-900', 'relic', 'Forgotten Frontier Recursive Depot'),
  sig(J154642, 'IXP-460', 'combat', 'Rampant Drone Fabricator'),
  sig(J154642, 'EJE-190', 'wormhole', 'Unstable Wormhole'),
  sig(J154642, 'JNR-001', 'wormhole', 'Unstable Wormhole'),
  sig(J154642, 'WAP-010', 'wormhole', 'Unstable Wormhole'),
  sig(J154642, 'ZFI-413', 'wormhole', 'Unstable Wormhole'),
  // Home.
  sig(HOME, 'CGJ-970', 'wormhole', 'Unstable Wormhole', { connectionId: 'home-tyb' }),
  sig(HOME, 'TNS-726', 'wormhole', 'Unstable Wormhole', { connectionId: 'home-ping' }),
  sig(HOME, 'TVW-128', 'wormhole', 'Unstable Wormhole', { connectionId: 'home-wh3' }),
  sig(HOME, 'CKL-008', 'wormhole', 'Unstable Wormhole'),
  sig(HOME, 'DMV-905', 'combat', 'Outpost Frontier Stronghold'),
  sig(HOME, 'WPR-000', 'combat', 'Outpost Frontier Stronghold'),
  sig(HOME, 'VPI-852', 'combat', 'Outpost Frontier Stronghold'),
  sig(HOME, 'WWA-572', 'combat', 'Outpost Frontier Stronghold'),
  sig(HOME, 'EJZ-108', 'combat', 'Fortification Frontier Stronghold'),
  sig(HOME, 'RAZ-578', 'combat', 'Fortification Frontier Stronghold'),
  sig(HOME, 'UVR-948', 'combat', 'Fortification Frontier Stronghold'),
  sig(HOME, 'JIR-942', 'combat', 'Solar Cell'),
  sig(HOME, 'VIO-269', 'combat', 'The Oruze Construct'),
  sig(HOME, 'EVN-028', 'relic', 'Collapsed Drifter Cache'),
  sig(HOME, 'YSO-272', 'data', 'Unsecured Frontier Receiver'),
];

/**
 * More of the same chain, scanned later: in J132048, two jumps out, a gas site probed to its group
 * only (no name yet), a named one, a signature not scanned at all and a relic site; in PING (WH2) a
 * data site, so data is found down two holes out of home.
 */
export const laterSignatures: readonly SignatureDto[] = [
  sig(J132048, 'ABC-100', 'gas', null),
  sig(J132048, 'ABC-101', 'gas', 'Minor Perimeter Reservoir'),
  sig(J132048, 'ABC-102', 'unknown', null),
  sig(J132048, 'ABC-103', 'relic', 'Forgotten Perimeter Coronation Platform'),
  sig(PING, 'DEF-200', 'data', 'Central Guristas Survey Site'),
];

/** The check exactly as it was stored: the category, and "Gas site" in the name. */
export const STORED_CHECK: SiteCheckDto = { id: '88a50b86', group: 'gas', name: 'Gas site', maxJumps: 3 };

const universeSystem = (
  id: number,
  name: string,
  security: number,
  whClass: number | null,
  regionName: string,
): UniverseSystemDto => ({
  id,
  name,
  regionName,
  constellationName: regionName,
  security,
  whClass,
  statics: [],
  effect: null,
});

export const chainUniverse: ReadonlyMap<number, UniverseSystemDto> = new Map(
  [
    universeSystem(HOME, 'J164751', -0.99, 3, 'C-R00000'),
    universeSystem(J154642, 'J154642', -0.99, 3, 'C-R00000'),
    universeSystem(J132048, 'J132048', -0.99, 2, 'B-R00000'),
    universeSystem(PING, 'PING', 0.4, null, 'Pure Blind'),
    universeSystem(TYB, 'TYB-69', -0.3, null, 'Detorid'),
    universeSystem(HARROULE, 'Harroule', 0.1, null, 'Placid'),
    universeSystem(HEK, '4-Hek', 0.8, null, 'Metropolis'),
    universeSystem(SESHALA, 'Seshala', 0.3, null, 'Khanid'),
  ].map((s) => [s.id, s]),
);
