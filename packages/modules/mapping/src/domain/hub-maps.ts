import {
  LIFETIME_MARK_HOURS,
  isScannerSignatureId,
  type ConnectionLifetimeDto,
  type LifetimeMark,
  type ShipSize,
  type TheraConnectionDto,
} from '@darkbeacon/shared';

/** The maps Darkbeacon keeps for every account, one per EVE-Scout hub. */
export const HUB_MAPS = [
  { hub: 'thera', name: 'Thera', solarSystemId: 31000005 },
  { hub: 'turnur', name: 'Turnur', solarSystemId: 30002086 },
] as const;
/**
 * Pochven as the in-game map draws it, one unit a step: each system's `position2D` in EVE's static
 * data (mapSolarSystems.jsonl), from the triangle's top left corner, y pointing down.
 */
export const POCHVEN_SYSTEMS: ReadonlyArray<readonly [solarSystemId: number, x: number, y: number]> = [
  // Krai Perun
  [30001372, 9, 0], // Kino
  [30000157, 8, 1], // Otela
  [30001445, 10, 1], // Nalvula
  [30005005, 7, 2], // Ignebaener
  [30002737, 11, 2], // Konola
  [30031392, 6, 3], // Komo
  [30002079, 12, 3], // Krirald
  [30010141, 5, 4], // Sakenta
  [30000192, 13, 4], // Otanuomi
  // Krai Veles
  [30001381, 4, 5], // Arvasaras
  [30002797, 3, 6], // Kaunokka
  [30045329, 2, 7], // Ichoriya
  [30003046, 1, 8], // Angymonne
  [30002702, 0, 9], // Archee
  [30005029, 2, 9], // Vale
  [30002652, 4, 9], // Ala
  [30000206, 6, 9], // Wirashoda
  [30020141, 8, 9], // Senda
  // Krai Svarog
  [30040141, 14, 5], // Urhinichi
  [30001413, 15, 6], // Nani
  [30002411, 16, 7], // Skarkon
  [30003495, 17, 8], // Raravoss
  [30045328, 10, 9], // Ahtila
  [30000021, 12, 9], // Kuharah
  [30002770, 14, 9], // Tunudan
  [30002225, 16, 9], // Harva
  [30003504, 18, 9], // Niarja
];
/** Pixels a unit, the same both ways: the closest at which no two nodes touch (six grid cells). */
export const POCHVEN_UNIT = 144;

export type HubMapKey = (typeof HUB_MAPS)[number]['hub'];

/** A hole is end of life under four hours. */
const EOL_HOURS = 4;
const HOUR = 3_600_000;

const SHIP_SIZES: Record<string, ShipSize> = {
  small: 'small',
  medium: 'medium',
  large: 'large',
  xlarge: 'xlarge',
  capital: 'capital',
};
const SIZE_ORDER: readonly ShipSize[] = ['small', 'medium', 'large', 'xlarge', 'capital'];
/** "Less than N hours" marks, shortest first (`expired` is not one a listed hole has). */
const MARKS = (Object.keys(LIFETIME_MARK_HOURS) as LifetimeMark[])
  .filter((m) => m !== 'expired')
  .sort((a, b) => LIFETIME_MARK_HOURS[a] - LIFETIME_MARK_HOURS[b]);

export interface PlannedHubConnection {
  /** The far side (the other end is the hub). */
  solarSystemId: number;
  timeStatus: 'normal' | 'eol';
  /** When it went end of life (four hours before it closes); null while it has not. */
  eolAt: number | null;
  shipSize: ShipSize;
  /** "Less than N hours" from when it closes; null when EVE-Scout gives no end. */
  lifetime: ConnectionLifetimeDto | null;
}

export interface PlannedHubSignature {
  solarSystemId: number;
  eveId: string;
  /** The hole's type on this side: its code, K162, or null when EVE-Scout does not say. */
  type: string | null;
  /** The system the hole leads to. */
  leadsTo: number;
}

export interface HubMapPlan {
  /** Every system the map shows: the hub first, then the holes' far sides by name. */
  systems: number[];
  connections: PlannedHubConnection[];
  signatures: PlannedHubSignature[];
}

/**
 * What a hub map shows for the holes EVE-Scout lists from that hub: the hub, every system a hole
 * leads to, one wormhole from the hub to each (several holes to one system make one connection,
 * with the largest ship and the longest life among them), and both signatures of every hole, the
 * type on the side it opens and K162 on the other.
 */
export function planHubMap(hubSystemId: number, holes: readonly TheraConnectionDto[]): HubMapPlan {
  const mine = holes
    .filter((h) => h.hubSystemId === hubSystemId && h.solarSystemId !== hubSystemId)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const bySystem = new Map<number, TheraConnectionDto[]>();
  for (const hole of mine)
    bySystem.set(hole.solarSystemId, [...(bySystem.get(hole.solarSystemId) ?? []), hole]);
  const connections = [...bySystem].map(([solarSystemId, list]): PlannedHubConnection => {
    const shipSize = list
      .map((h) => SHIP_SIZES[h.maxShipSize ?? ''] ?? 'large')
      .reduce((a, b) => (SIZE_ORDER.indexOf(b) > SIZE_ORDER.indexOf(a) ? b : a));
    // The one that stays open longest decides how long the way is there (no end: open).
    const longest = list.reduce((a, b) =>
      a.expiresAt === null ? a : b.expiresAt === null || b.expiresAt > a.expiresAt ? b : a,
    );
    const eol = longest.remainingHours !== null && longest.remainingHours < EOL_HOURS;
    return {
      solarSystemId,
      timeStatus: eol ? 'eol' : 'normal',
      eolAt: eol && longest.expiresAt !== null ? longest.expiresAt - EOL_HOURS * HOUR : null,
      shipSize,
      lifetime: lifetimeOf(longest),
    };
  });
  const signatures: PlannedHubSignature[] = [];
  const seen = new Set<string>();
  const add = (signature: PlannedHubSignature) => {
    const key = `${signature.solarSystemId}:${signature.eveId}`;
    if (seen.has(key) || !isScannerSignatureId(signature.eveId)) return;
    seen.add(key);
    signatures.push(signature);
  };
  for (const hole of mine) {
    const outward = hole.whExitsOutward ?? null;
    const typed = hole.whType;
    if (hole.hubSignature)
      add({
        solarSystemId: hubSystemId,
        eveId: hole.hubSignature,
        type: outward === null ? null : outward ? typed : 'K162',
        leadsTo: hole.solarSystemId,
      });
    if (hole.signature)
      add({
        solarSystemId: hole.solarSystemId,
        eveId: hole.signature,
        type: outward === null ? null : outward ? 'K162' : typed,
        leadsTo: hubSystemId,
      });
  }
  return { systems: [hubSystemId, ...bySystem.keys()], connections, signatures };
}

/**
 * The shortest "less than N hours" mark the hole is under, set when it went under it (so the mark
 * stays the same between two reads of the feed); null when EVE-Scout gives no end or it has more
 * than the longest mark left.
 */
function lifetimeOf(hole: TheraConnectionDto): ConnectionLifetimeDto | null {
  if (hole.expiresAt === null || hole.remainingHours === null) return null;
  const mark = MARKS.find((m) => LIFETIME_MARK_HOURS[m] >= hole.remainingHours!);
  return mark ? { mark, at: hole.expiresAt - LIFETIME_MARK_HOURS[mark] * HOUR } : null;
}
