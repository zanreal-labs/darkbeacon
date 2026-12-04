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
