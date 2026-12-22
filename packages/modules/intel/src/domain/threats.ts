import { CAPSULE_TYPE_IDS, HOUR, MINUTE } from './activity.js';
import { isPlayerCorporation, type Killmail } from './killmail.js';

/**
 * Threats read from killmails: gate camps, battles and wormhole evictions. Everything is worked
 * out from the killmails kept, so nothing is stored and a threat ends by itself when its
 * killmails are old enough.
 *
 * The thresholds were set on zKillboard's feed and on the evictions eveapex.com listed for the
 * week of 2026-12-15 (docs/decisions.md, "Threats").
 */
export const THREAT_KINDS = ['gate-camp', 'battle', 'eviction'] as const;
export type ThreatKind = (typeof THREAT_KINDS)[number];

/** An alliance, or a corporation without one, with the most pilots it had on one killmail. */
export interface ThreatGroup {
  kind: 'corporation' | 'alliance';
  id: number;
  pilots: number;
}

export interface Threat {
  kind: ThreatKind;
  systemId: number;
  /** The first and the newest killmail that make it (epoch ms). */
  since: number;
  lastAt: number;
  /** Ships destroyed (pods and structures left out). */
  kills: number;
  /** The fewest pilots that can have been there. */
  pilots: number;
  /** Upwell structures and starbases destroyed (evictions). */
  structures: number;
  /** The stargate a camp sits on. */
  gateId: number | null;
  /** Who does it, most pilots first (at most three). */
  groups: ThreatGroup[];
}

/** SDE categories of victims, as zKillboard labels them (`cat:65`). */
const SHIP = 6;
const STARBASE = 23;
export const STRUCTURE = 65;
/** The Metenox Moon Drill: an Upwell structure nobody lives in. */
const METENOX = 81826;

/** Fights are read this far back. */
export const FIGHT_WINDOW = HOUR;
/** A camp without a kill for this long has likely moved on. */
const CAMP_QUIET = 40 * MINUTE;
const CAMP_VICTIMS = 2;
/** One pilot (smartbombs, an instalocker) needs more victims to count as a camp. */
const CAMP_VICTIMS_SOLO = 3;

/** A battle without a kill for this long is over. */
const BATTLE_QUIET = 20 * MINUTE;
const BATTLE_SHIPS = 5;
const BATTLE_PILOTS = 20;
/** Smaller groups do not count: duels and ganks at a trade hub are no battle. */
const BATTLE_GROUP = 3;

/** Evictions are read this far back: structures come out of their timers a day or more apart. */
export const EVICTION_WINDOW = 48 * HOUR;
/** An eviction with nothing destroyed for this long is over. */
const EVICTION_QUIET = 12 * HOUR;
/** Ships that must die around a single structure; an abandoned one is shot without a fight. */
const EVICTION_SHIPS = 3;
/** Kills this long before the first structure died belong to the eviction. */
const EVICTION_LEAD = 6 * HOUR;

/** Stargates have item ids from 50 000 000 to 59 999 999 (ESI's id ranges). */
export function isStargate(id: number | null): id is number {
  return id !== null && id >= 50_000_000 && id < 60_000_000;
}

/** An Upwell structure someone lives in or works from. */
export function isHomeStructure(kill: Killmail): boolean {
  return kill.category === STRUCTURE && kill.victim.shipTypeId !== METENOX;
}

const isShip = (kill: Killmail) =>
  (kill.category === SHIP || kill.category === null) &&
  !(kill.victim.shipTypeId !== null && CAPSULE_TYPE_IDS.has(kill.victim.shipTypeId));

type GroupKey = `${ThreatGroup['kind']}:${number}`;

function keyOf(corporationId: number | null, allianceId: number | null): GroupKey | null {
  if (allianceId !== null) return `alliance:${allianceId}`;
  return isPlayerCorporation(corporationId) ? `corporation:${corporationId}` : null;
}

/** Pilots per group on one killmail; NPCs left out. */
function attackersOf(kill: Killmail): Map<GroupKey, number> {
  const groups = new Map<GroupKey, number>();
  for (const a of kill.attackers) {
    const key = keyOf(a.corporationId, a.allianceId);
    if (key) groups.set(key, (groups.get(key) ?? 0) + a.pilots);
  }
  return groups;
}

/** The most pilots each group had on one killmail, over all of them, most first. */
function strengths(kills: readonly Killmail[]): Map<GroupKey, number> {
  const most = new Map<GroupKey, number>();
  for (const kill of kills)
    for (const [key, pilots] of attackersOf(kill)) most.set(key, Math.max(most.get(key) ?? 0, pilots));
  return new Map([...most].sort((a, b) => b[1] - a[1]));
}

function topGroups(most: ReadonlyMap<GroupKey, number>): ThreatGroup[] {
  return [...most].slice(0, 3).map(([key, pilots]) => {
    const [kind, id] = key.split(':') as [ThreatGroup['kind'], string];
    return { kind, id: Number(id), pilots };
  });
}

const sum = (values: Iterable<number>) => [...values].reduce((a, b) => a + b, 0);

function span(kills: readonly Killmail[]): Pick<Threat, 'since' | 'lastAt'> {
  const times = kills.map((k) => k.time);
  return { since: Math.min(...times), lastAt: Math.max(...times) };
}

function bySystem(kills: readonly Killmail[]): Map<number, Killmail[]> {
  const systems = new Map<number, Killmail[]>();
  for (const kill of kills) {
    const list = systems.get(kill.systemId);
    if (list) list.push(kill);
    else systems.set(kill.systemId, [kill]);
  }
  return systems;
}

/** Both sides lost ships: some group killed and was killed, with enough pilots and wrecks. */
function battleOf(systemId: number, ships: readonly Killmail[], now: number): Threat | null {
  if (ships.length < BATTLE_SHIPS) return null;
  const at = span(ships);
  if (now - at.lastAt > BATTLE_QUIET) return null;
  const most = new Map([...strengths(ships)].filter(([, pilots]) => pilots >= BATTLE_GROUP));
  const victims = new Set(ships.map((k) => keyOf(k.victim.corporationId, k.victim.allianceId)));
  const bothWays = [...victims].some((key) => key !== null && most.has(key));
  const pilots = sum(most.values());
  if (!bothWays || pilots < BATTLE_PILOTS) return null;
  return {
    kind: 'battle',
    systemId,
    ...at,
    kills: ships.length,
    pilots,
    structures: 0,
    gateId: null,
    groups: topGroups(most),
  };
}

/** The same group killing different pilots at one stargate. */
function campsOf(systemId: number, ships: readonly Killmail[], now: number): Threat[] {
  const gates = new Map<number, Killmail[]>();
  for (const kill of ships) {
    if (!isStargate(kill.locationId)) continue;
    const list = gates.get(kill.locationId);
    if (list) list.push(kill);
    else gates.set(kill.locationId, [kill]);
  }
  const camps: Threat[] = [];
  for (const [gateId, kills] of gates) {
    let best: { key: GroupKey; kills: Killmail[]; victims: number } | null = null;
    for (const key of strengths(kills).keys()) {
      const own = kills.filter(
        (k) => attackersOf(k).has(key) && keyOf(k.victim.corporationId, k.victim.allianceId) !== key,
      );
      const victims = new Set(own.map((k) => k.victim.characterId ?? `kill:${k.id}`)).size;
      const crew = Math.max(0, ...own.map((k) => attackersOf(k).get(key)!));
      if (victims < (crew > 1 ? CAMP_VICTIMS : CAMP_VICTIMS_SOLO)) continue;
      if (!best || victims > best.victims) best = { key, kills: own, victims };
    }
    if (!best) continue;
    const at = span(best.kills);
    if (now - at.lastAt > CAMP_QUIET) continue;
    const most = strengths(best.kills);
    camps.push({
      kind: 'gate-camp',
      systemId,
      ...at,
      kills: best.kills.length,
      pilots: Math.max(...best.kills.map((k) => sum(attackersOf(k).values()))),
      structures: 0,
      gateId,
      groups: topGroups(most),
    });
  }
  return camps;
}

/**
 * Battles and gate camps going on now, from the killmails of the last `FIGHT_WINDOW`. A battle on
 * a gate is a battle, not a camp too.
 */
export function detectFights(kills: readonly Killmail[], now: number): Threat[] {
  const recent = kills.filter((k) => !k.npc && isShip(k) && k.time > now - FIGHT_WINDOW && k.time <= now);
  return [...bySystem(recent)].flatMap(([systemId, ships]) => {
    const battle = battleOf(systemId, ships, now);
    return battle ? [battle] : campsOf(systemId, ships, now);
  });
}

/**
 * Evictions going on in wormhole space, from every killmail of the systems that lost an Upwell
 * structure in the last `EVICTION_WINDOW`: a second structure (a starbase counts) or a fight goes
 * with the first. Killmails seldom warn before that: structures are reinforced without one.
 */
export function detectEvictions(kills: readonly Killmail[], now: number): Threat[] {
  const pvp = kills.filter((k) => !k.npc && k.time <= now);
  return [...bySystem(pvp)].flatMap(([systemId, all]): Threat[] => {
    const homes = all.filter((k) => isHomeStructure(k) && k.time > now - EVICTION_WINDOW);
    if (homes.length === 0) return [];
    const start = Math.min(...homes.map((k) => k.time)) - EVICTION_LEAD;
    const related = all.filter((k) => k.time >= start);
    const structures = related.filter((k) => k.category === STRUCTURE || k.category === STARBASE);
    const ships = related.filter(isShip);
    if (structures.length < 2 && ships.length < EVICTION_SHIPS) return [];
    const counted = [...structures, ...ships];
    const at = span(counted);
    if (now - at.lastAt > EVICTION_QUIET) return [];
    // Who shot the structures, not who came for the wrecks.
    const most = strengths(structures);
    return [
      {
        kind: 'eviction',
        systemId,
        ...at,
        kills: ships.length,
        pilots: sum(most.values()),
        structures: structures.length,
        gateId: null,
        groups: topGroups(most),
      },
    ];
  });
}
