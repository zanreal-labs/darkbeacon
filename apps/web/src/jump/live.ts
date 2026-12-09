import type {
  CharacterLocationDto,
  ConnectionDto,
  RouteSkip,
  SignatureDto,
  TheraDto,
} from '@darkbeacon/shared';
import type { TravelLeg } from './travel';

/*
 * A route flown live: the planner follows one of my tracked characters, marks the legs it flew,
 * re-plans from where it is when it leaves the route, and says when a hole on the way changed.
 */

/** The biggest hull of a fleet, as the map's holes limit it (`ShipSize` of a connection). */
export type FleetSize = 'small' | 'medium' | 'large';

export const FLEET_SIZES: ReadonlyArray<{ value: FleetSize; label: string }> = [
  { value: 'small', label: 'Frigate or destroyer' },
  { value: 'medium', label: 'Cruiser or battlecruiser' },
  { value: 'large', label: 'Battleship' },
];

/** The holes a fleet of that size cannot take, as route options skip them. */
export const FLEET_SKIP: Record<FleetSize, readonly RouteSkip[]> = {
  small: [],
  medium: ['frigate'],
  large: ['frigate', 'medium'],
};

/** In the address (`fleet=`): absent for the smallest, which every hole takes. */
const FLEET_PARAM: Record<FleetSize, string | null> = { small: null, medium: 'cruiser', large: 'battleship' };

export function fleetParam(size: FleetSize): string | null {
  return FLEET_PARAM[size];
}

export function fleetFromParam(value: string | null): FleetSize | null {
  if (value === 'cruiser') return 'medium';
  if (value === 'battleship') return 'large';
  return null;
}

export function isFleetSize(value: unknown): value is FleetSize {
  return value === 'small' || value === 'medium' || value === 'large';
}

/**
 * How often my characters' places are read while a route is flown live: as often as the server
 * reads them from ESI (the tracking poller's location cadence, 5 s; ESI caches them as long).
 */
export const LIVE_POLL_MS = 5_000;

/**
 * The character a live route follows: one of mine tracked on a map, with a known place. The one
 * the map follows (or my main there) first, else one online, else any.
 */
export function livePilot(
  characters: readonly CharacterLocationDto[],
  preferred: number | null,
): CharacterLocationDto | null {
  const usable = characters.filter((c) => c.solarSystemId !== null && c.trackedOn.length > 0);
  return (
    usable.find((c) => c.characterId === preferred && c.online !== false) ??
    usable.find((c) => c.online === true) ??
    usable.find((c) => c.characterId === preferred) ??
    usable[0] ??
    null
  );
}

/**
 * Where a pilot now in `at` is on the legs ahead: how many of them they flew (0 still at the
 * start), or null when `at` is not on them (off the route).
 */
export function progressOn(ahead: readonly TravelLeg[], at: number): number | null {
  if (ahead.length === 0) return null;
  if (ahead[0]!.from.id === at) return 0;
  const k = ahead.findIndex((leg) => leg.to.id === at);
  return k < 0 ? null : k + 1;
}

/** The signature a leg leaves its system through, as far as the map and EVE-Scout know it. */
export interface Hop {
  /** "ABC-123"; null when nobody wrote it down. */
  signature: string | null;
  /** The wormhole type on this side ("D845", "K162"); null when unknown. */
  type: string | null;
}

/**
 * The hole a wormhole leg is taken through, from this side: a map connection by its signature in
 * the system the leg leaves (its type, else K162 when the far side's signature has the type); a
 * Thera or Turnur hole by EVE-Scout's signature on this side, the type only when EVE-Scout says
 * which side has it. Null for stargates and bridges.
 */
export function hopOf(
  leg: TravelLeg,
  signatures: readonly SignatureDto[] | null | undefined,
  scout: TheraDto | null | undefined,
): Hop | null {
  if (leg.kind === 'gate' || leg.kind === 'ansiblex') return null;
  if (leg.hole) {
    const hole = leg.hole;
    const hub = leg.from.id === hole.hubSystemId;
    const outward = scout?.connections.find((c) => c.id === hole.id)?.whExitsOutward;
    return {
      signature: (hub ? hole.hubSignature : hole.signature) ?? null,
      type: outward == null || !hole.whType ? null : hub === outward ? hole.whType : 'K162',
    };
  }
  if (!leg.connectionId) return { signature: null, type: null };
  const ofHole = (signatures ?? []).filter((s) => s.connectionId === leg.connectionId);
  const here = ofHole.find((s) => s.solarSystemId === leg.from.id);
  const there = ofHole.find((s) => s.solarSystemId === leg.to.id);
  const farType = there?.type ?? null;
  return {
    signature: here?.eveId ?? null,
    type: here?.type ?? (farType && farType !== 'K162' ? 'K162' : null),
  };
}

/** A hop as the pilot reads it: "ABC-123, K162", "ABC-123", or null without a signature. */
export function hopText(hop: Hop | null): string | null {
  if (!hop?.signature) return null;
  return hop.type ? `${hop.signature}, ${hop.type}` : hop.signature;
}

/** What to do in the system a leg leaves, in a line. */
export function stepText(leg: TravelLeg, hop: Hop | null): string {
  if (leg.kind === 'gate') return `Take the gate to ${leg.to.name}`;
  if (leg.kind === 'ansiblex') return `Take the Ansiblex to ${leg.to.name}`;
  const sig = hopText(hop);
  return sig ? `Warp to ${sig}` : `Find the hole to ${leg.to.name}`;
}

/** How a leg leaves its system, short, under the system on the route: the signature or the gate. */
export function leaveText(leg: TravelLeg, hop: Hop | null): string {
  if (leg.kind === 'gate') return `Gate to ${leg.to.name}`;
  if (leg.kind === 'ansiblex') return `Ansiblex to ${leg.to.name}`;
  return hopText(hop) ?? `Hole to ${leg.to.name}, no signature`;
}

/** What changed on a hole of the route between two looks at the chain. */
export interface ChainChange {
  leg: TravelLeg;
  what: 'closed' | 'eol' | 'critical';
}

/**
 * The first map hole on the legs ahead that closed (its connection is gone), went end of life or
 * critical since the chain was last read; null when none did. EVE-Scout's holes are not the map's.
 */
export function chainChange(
  ahead: readonly TravelLeg[],
  before: readonly ConnectionDto[],
  after: readonly ConnectionDto[],
): ChainChange | null {
  const was = new Map(before.map((c) => [c.id, c]));
  const now = new Map(after.map((c) => [c.id, c]));
  for (const leg of ahead) {
    if (!leg.connectionId || leg.hole) continue;
    const old = was.get(leg.connectionId);
    if (!old) continue;
    const next = now.get(leg.connectionId);
    if (!next) return { leg, what: 'closed' };
    if (next.timeStatus === 'eol' && old.timeStatus !== 'eol') return { leg, what: 'eol' };
    if (next.massStatus === 'critical' && old.massStatus !== 'critical') return { leg, what: 'critical' };
  }
  return null;
}

/** The one line a re-plan says. */
export function changeText(change: ChainChange, place: (id: number, name: string) => string): string {
  const to = place(change.leg.to.id, change.leg.to.name);
  const what =
    change.what === 'closed' ? 'closed' : change.what === 'eol' ? 'is end of life' : 'is at critical mass';
  return `The hole to ${to} ${what}. Route planned again.`;
}

/** The state of a map hole ahead worth a word on the route: end of life, critical, both or none. */
export function holeWarning(
  leg: TravelLeg,
  connections: readonly ConnectionDto[] | null | undefined,
): 'EOL' | 'Critical' | null {
  if (!leg.connectionId) return null;
  const c = connections?.find((x) => x.id === leg.connectionId);
  if (!c) return null;
  if (c.massStatus === 'critical') return 'Critical';
  if (c.timeStatus === 'eol') return 'EOL';
  return null;
}
