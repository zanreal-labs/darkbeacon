import { z } from 'zod';
import { EveId } from './common.js';

/**
 * Where a known structure comes from: `npc` an NPC station (SDE), `public` an Upwell structure
 * anyone may dock at (ESI `GET /universe/structures`), `access` one the viewer's characters are on
 * the access list of (their structure search), which only accounts that character is linked to see.
 */
export const KnownStructureSource = z.enum(['npc', 'public', 'access']);
export type KnownStructureSource = z.infer<typeof KnownStructureSource>;

/**
 * An Upwell structure's state as ESI's corporation structures list says (`state`): reinforced,
 * vulnerable to the next stage, anchoring and so on. A state ESI adds later reads as `unknown`.
 */
export const StructureState = z.enum([
  'anchor_vulnerable',
  'anchoring',
  'armor_reinforce',
  'armor_vulnerable',
  'deploy_vulnerable',
  'fitting_invulnerable',
  'hull_reinforce',
  'hull_vulnerable',
  'online_deprecated',
  'onlining_vulnerable',
  'shield_vulnerable',
  'unanchored',
  'unknown',
]);
export type StructureState = z.infer<typeof StructureState>;

/**
 * How one of my corporations' structures stands, as a character of it with the Station_Manager
 * role reads it (ESI `GET /corporations/{id}/structures`, scope `esi-corporations.read_structures.v1`,
 * cached an hour by ESI). ESI gives no shield or armour percentages, only the state and its timer.
 */
export const StructureStatusDto = z.object({
  /** When the fuel runs out; null: no fuel in it (low power). */
  fuelExpires: z.number().nullable(),
  state: StructureState,
  /** The current state's timer (a reinforcement's end: when it comes out and can be shot again). */
  stateTimerStart: z.number().nullable(),
  stateTimerEnd: z.number().nullable(),
  /** The hour (EVE time, 0-23) reinforcements end around; null when not known. */
  reinforceHour: z.number().int().nullable(),
  services: z.array(z.object({ name: z.string(), online: z.boolean() })),
  /** When unanchoring ends, while it unanchors. */
  unanchorsAt: z.number().nullable(),
  /** When this was read from EVE. */
  readAt: z.number(),
  /**
   * When the fuel ran out at each read where that moved (a refuel, a service on or off), oldest
   * first, for the last 90 days: the fuel's burndown.
   */
  fuelHistory: z.array(z.object({ at: z.number(), fuelExpires: z.number().nullable() })).optional(),
});
export type StructureStatusDto = z.infer<typeof StructureStatusDto>;

const DAY_MS = 24 * 60 * 60_000;
/** Fuel for less than this is worth knowing about... */
export const FUEL_WATCH_MS = 30 * DAY_MS;
/** ...less than this eats into the reserve... */
export const FUEL_RESERVE_MS = 14 * DAY_MS;
/** ...less than this needs a refuel... */
export const FUEL_LOW_MS = 7 * DAY_MS;
/** ...and less than this needs it now. */
export const FUEL_CRITICAL_MS = DAY_MS;

/** What is wrong with a structure, worst first; null when nothing is. */
export type StructureTrouble =
  | 'reinforced'
  | 'vulnerable'
  | 'unanchoring'
  | 'low-power'
  | 'fuel-critical'
  | 'fuel-low'
  | 'fuel-reserve'
  | 'fuel-watch';

/**
 * The worst thing about a structure now: reinforced (a timer runs), open to the next stage of an
 * attack, unanchoring, out of fuel (low power), fuel for under a day, 7 days, 14 days (the reserve), 30 days.
 */
export function structureTrouble(status: StructureStatusDto, now: number): StructureTrouble | null {
  if (status.state === 'armor_reinforce' || status.state === 'hull_reinforce') return 'reinforced';
  if (status.state === 'armor_vulnerable' || status.state === 'hull_vulnerable') return 'vulnerable';
  if (status.unanchorsAt !== null && status.unanchorsAt > now) return 'unanchoring';
  if (status.fuelExpires === null || status.fuelExpires <= now) return 'low-power';
  const left = status.fuelExpires - now;
  if (left < FUEL_CRITICAL_MS) return 'fuel-critical';
  if (left < FUEL_LOW_MS) return 'fuel-low';
  if (left < FUEL_RESERVE_MS) return 'fuel-reserve';
  if (left < FUEL_WATCH_MS) return 'fuel-watch';
  return null;
}

/** A station or Upwell structure in a system, as EVE says (not the map's own structure notes). */
export const KnownStructureDto = z.object({
  id: EveId,
  name: z.string(),
  solarSystemId: EveId,
  /** The structure's type (Astrahus, Raitaru...); null for NPC stations and when ESI leaves it out. */
  typeId: EveId.nullable(),
  typeName: z.string().nullable(),
  /**
   * The owning corporation, with its alliance (null: none, or not known yet) for standings set
   * alliance-wide; null for NPC stations.
   */
  owner: z
    .object({
      id: EveId,
      name: z.string().nullable(),
      ticker: z.string().nullable(),
      allianceId: EveId.nullable().optional(),
    })
    .nullable(),
  source: KnownStructureSource,
  /** Fuel, state and timers, for a structure of one of my corporations; absent otherwise. */
  status: StructureStatusDto.optional(),
});
export type KnownStructureDto = z.infer<typeof KnownStructureDto>;

/** GET /api/universe/structures?systems=1,2,3 */
export const KnownStructuresQuery = z.object({
  systems: z
    .string()
    .transform((s) => s.split(',').filter(Boolean).map(Number))
    .pipe(z.array(EveId).min(1).max(25)),
});
export type KnownStructuresQuery = z.infer<typeof KnownStructuresQuery>;

export const KnownStructuresDto = z.object({
  /** Every known station and structure of the asked systems, stations first, then by name. */
  structures: z.array(KnownStructureDto),
  /**
   * Why structures the viewer's characters may use are missing: `scope` none of them granted the
   * structure search and structure reads, `unavailable` EVE did not answer; null when they are in.
   */
  access: z.enum(['scope', 'unavailable']).nullable(),
});
export type KnownStructuresDto = z.infer<typeof KnownStructuresDto>;

/**
 * GET /api/universe/structures/systems?types=35834,40340: the systems with an Upwell structure of
 * one of these types, from the shared public catalogue and what my characters found in systems
 * looked up before (access lists included; the jump planner lands there).
 */
export const StructureSystemsQuery = z.object({
  types: z
    .string()
    .transform((s) => s.split(',').filter(Boolean).map(Number))
    .pipe(z.array(EveId).min(1).max(32)),
});
export type StructureSystemsQuery = z.infer<typeof StructureSystemsQuery>;

export const StructureSystemsDto = z.object({
  /** Each system with a structure of an asked type, and which of those types stand there. */
  systems: z.array(z.object({ solarSystemId: EveId, typeIds: z.array(EveId) })),
  /**
   * `scope` while the public catalogue was never read (no linked character granted
   * `esi-universe.read_structures.v1`) and my characters found none either; null otherwise.
   */
  access: z.enum(['scope']).nullable(),
});
export type StructureSystemsDto = z.infer<typeof StructureSystemsDto>;
