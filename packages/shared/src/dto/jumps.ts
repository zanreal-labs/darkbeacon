import { z } from 'zod';
import { EveId, Timestamp } from './common.js';

/**
 * Jump planner: capital jump routes across known space (docs/decisions.md, "Jump planner").
 * Ships, ranges and fuel come from the SDE; the rules from the sources cited there.
 */

/** Hulls with a jump drive, as SDE ship groups make them. */
export const JUMP_HULLS = [
  'jump_freighter',
  'black_ops',
  'rorqual',
  'carrier',
  'command_carrier',
  'dreadnought',
  'lancer',
  'force_auxiliary',
  'supercarrier',
  'titan',
] as const;
export const JumpHull = z.enum(JUMP_HULLS);
export type JumpHull = z.infer<typeof JumpHull>;

export const Isotope = z.enum(['helium', 'hydrogen', 'nitrogen', 'oxygen']);
export type Isotope = z.infer<typeof Isotope>;

/** The cynosural field a hull jumps to most cheaply: covert (black ops), industrial or a normal one. */
export const CynoKind = z.enum(['regular', 'industrial', 'covert']);
export type CynoKind = z.infer<typeof CynoKind>;

const SkillLevel = z.number().int().min(0).max(5);

/** Jump Drive Calibration (range), Jump Fuel Conservation and Jump Freighters (fuel). */
export const JumpSkills = z.object({
  jdc: SkillLevel.default(5),
  jfc: SkillLevel.default(4),
  jf: SkillLevel.default(4),
});
export type JumpSkills = z.infer<typeof JumpSkills>;

/** A ship the planner knows, with its SDE values. */
export const JumpShipDto = z.object({
  typeId: EveId,
  name: z.string(),
  hull: JumpHull,
  /** Base range in light years (before Jump Drive Calibration). */
  rangeLy: z.number(),
  /** Isotopes per light year before skills. */
  fuelPerLy: z.number(),
  isotope: Isotope,
  /** Share of the distance that counts for fatigue: 0.1 jump freighters and Rorqual, 0.25 black ops. */
  fatigueMultiplier: z.number(),
  /** Hull mass in kg. */
  mass: z.number(),
  /** Can bridge other ships (titan portal, black ops covert portal). */
  bridges: z.boolean(),
  /** May travel in high-sec (jump freighters and black ops): jump out of it, take its gates. */
  highSec: z.boolean(),
  /** May use Ansiblex jump bridges. */
  ansiblex: z.boolean(),
  cyno: CynoKind,
});
export type JumpShipDto = z.infer<typeof JumpShipDto>;

export const JumpMetaDto = z.object({
  /** Version of the k-space dataset (a hash); part of the dataset's address. */
  version: z.string(),
  /** The SDE build it was made from. */
  source: z.string(),
  ships: z.array(JumpShipDto),
  /** Range bonus per level of Jump Drive Calibration (0.2 = 20 %). */
  rangeBonusPerLevel: z.number(),
  /** Ansiblex bridges link systems at most this far apart. */
  ansiblexRangeLy: z.number(),
});
export type JumpMetaDto = z.infer<typeof JumpMetaDto>;

/**
 * Known space for the planner's map, columnar: index `i` of every `systems` array is one system.
 * Positions in light years (x east, y up, z north); `gates` are index pairs.
 */
export const JumpUniverseDto = z.object({
  version: z.string(),
  source: z.string(),
  regions: z.array(z.object({ id: EveId, name: z.string() })),
  systems: z.object({
    id: z.array(z.number()),
    name: z.array(z.string()),
    region: z.array(z.number()),
    security: z.array(z.number()),
    x: z.array(z.number()),
    y: z.array(z.number()),
    z: z.array(z.number()),
    /** 1 NPC station, 2 Pochven, 4 Zarzakh. */
    flags: z.array(z.number()),
  }),
  gates: z.array(z.number()),
});
export type JumpUniverseDto = z.infer<typeof JumpUniverseDto>;

export const JUMP_FLAG_STATION = 1;
export const JUMP_FLAG_POCHVEN = 2;
export const JUMP_FLAG_ZARZAKH = 4;

export const JumpUniverseQuery = z.object({ v: z.string().max(64).optional() });

/**
 * How stargates may be used, always after the last jump: never; `finish`, only where no jump
 * reaches (into high-sec); `shortcut`, also where a gate saves a jump (a destination one gate on).
 */
export const JumpGateUse = z.enum(['never', 'finish', 'shortcut']);
export type JumpGateUse = z.infer<typeof JumpGateUse>;

export const JumpPlanRequest = z.object({
  shipTypeId: EveId,
  origin: EveId,
  destination: EveId,
  /** Systems to stop at on the way, in order. */
  via: z.array(EveId).max(10).default([]),
  /** Back to the origin after the destination. */
  roundTrip: z.boolean().default(false),
  skills: JumpSkills.default({ jdc: 5, jfc: 4, jf: 4 }),
  avoidSystems: z.array(EveId).max(500).default([]),
  avoidRegions: z.array(EveId).max(100).default([]),
  /** Land (light the cyno) in systems with an NPC station to dock in, even at the cost of more fuel. */
  preferStations: z.boolean().default(true),
  /**
   * Systems with an Upwell structure of the kinds the pilot lands at (`DOCK_STRUCTURES`), as the
   * public catalogue and the pilot's map know them: landing there counts as docking, as a station
   * does with `preferStations`, at the cost of more fuel. Empty: structures do not count.
   */
  docks: z.array(EveId).max(6000).default([]),
  /**
   * A filter, not a preference: jumps land only in these systems (the trip's own points apart),
   * e.g. the systems with a Keepstar. Null: anywhere a cyno can be lit.
   */
  landOnly: z.array(EveId).max(8000).nullable().default(null),
  /** Stargates: none by default (capitals light their way). */
  gates: JumpGateUse.default('never'),
  /** Never enter high-sec, as the `outlaw` route mode. */
  outlaw: z.boolean().default(false),
  /** Ansiblex jump bridges the pilot may take (the maps' own), each used both ways. */
  ansiblex: z
    .array(z.object({ from: EveId, to: EveId }))
    .max(2000)
    .default([]),
  /** Wait between jumps so fatigue stays at or under this (minutes). */
  maxFatigueMinutes: z.number().int().min(10).max(300).nullable().default(null),
  /** Fatigue the pilot has now (minutes). */
  fatigueNowMinutes: z.number().int().min(0).max(300).default(0),
  /** Mass bridged at every leg (tonnes), for titan and black ops bridge fuel. */
  bridgeTonnes: z.number().min(0).max(100_000_000).nullable().default(null),
});
export type JumpPlanRequest = z.input<typeof JumpPlanRequest>;
export type JumpPlanInput = z.output<typeof JumpPlanRequest>;

export const JumpSystemRefDto = z.object({
  id: EveId,
  name: z.string(),
  security: z.number(),
  region: z.string(),
  station: z.boolean(),
  /**
   * A place to dock the pilot asked to land at: an NPC station (`preferStations`) or a system of
   * `docks`. Null when the plan was asked to land anywhere.
   */
  dock: z.boolean().nullable().default(null),
});
export type JumpSystemRefDto = z.infer<typeof JumpSystemRefDto>;

/**
 * Upwell structures a jump-drive pilot may want to land at, grouped as pilots pick them, with the
 * type ids of each (as `GET /universe/types/{id}` names them) and who may dock there
 * (wiki.eveuniversity.org/Upwell_structures, maximum docking size): Keepstars every ship,
 * supercarriers and titans too; Fortizars and Sotiyos capitals; the rest subcapitals (the Tatara
 * also the Rorqual).
 */
export const DOCK_STRUCTURES = ['keepstar', 'fortizar', 'sotiyo', 'other'] as const;
export const DockStructure = z.enum(DOCK_STRUCTURES);
export type DockStructure = z.infer<typeof DockStructure>;

export const DOCK_STRUCTURE_TYPES: Readonly<Record<DockStructure, readonly number[]>> = {
  // Keepstar, Upwell Palatine Keepstar.
  keepstar: [35834, 40340],
  // Fortizar and the faction Fortizars ('Moreau', 'Draccous', 'Horizon', 'Marginis', 'Prometheus').
  fortizar: [35833, 47512, 47513, 47514, 47515, 47516],
  sotiyo: [35827],
  // Astrahus, Raitaru, Azbel, Athanor, Tatara.
  other: [35832, 35825, 35826, 35835, 35836],
};

export const DOCK_STRUCTURE_LABELS: Readonly<Record<DockStructure, string>> = {
  keepstar: 'Keepstar',
  fortizar: 'Fortizar',
  sotiyo: 'Sotiyo',
  other: 'Other Upwell',
};

/** Who may dock at each kind, one sentence for the pilot. */
export const DOCK_STRUCTURE_HINTS: Readonly<Record<DockStructure, string>> = {
  keepstar: 'Keepstars dock every ship, supercarriers and titans too',
  fortizar: 'Fortizars (faction ones too) dock capitals, not supercarriers or titans',
  sotiyo: 'Sotiyos dock capitals, not supercarriers or titans',
  other:
    'Astrahus, Raitaru, Azbel, Athanor and Tatara: no carriers, dreadnoughts or supercapitals; the Tatara docks the Rorqual',
};

/** The kind of dock an Upwell type id is; null for types no pilot lands at (Ansiblex, Pharolux...). */
export function dockStructureOf(typeId: number): DockStructure | null {
  for (const kind of DOCK_STRUCTURES) if (DOCK_STRUCTURE_TYPES[kind].includes(typeId)) return kind;
  return null;
}

export const JumpLegKind = z.enum(['jump', 'gate', 'ansiblex']);
export type JumpLegKind = z.infer<typeof JumpLegKind>;

export const JumpLegDto = z.object({
  kind: JumpLegKind,
  from: JumpSystemRefDto,
  to: JumpSystemRefDto,
  /** The leg ends at a stop the pilot asked for (not the end of the trip). */
  stop: z.boolean().default(false),
  /** Straight-line distance in light years. */
  ly: z.number(),
  /** Isotopes for this leg (0 for gates and Ansiblex). */
  fuel: z.number().int(),
  /** Isotopes a bridge for `bridgeTonnes` costs on this leg; null without bridging. */
  bridgeFuel: z.number().int().nullable(),
  /** Minutes to wait before this leg: the activation timer, or longer to keep fatigue under the cap. */
  waitMinutes: z.number(),
  /** Jump activation timer after the leg (minutes). */
  activationMinutes: z.number(),
  /** Jump fatigue after the leg (minutes). */
  fatigueMinutes: z.number(),
});
export type JumpLegDto = z.infer<typeof JumpLegDto>;

export const JumpProblem = z.enum([
  'unknown_ship',
  'unknown_system',
  'same_system',
  'origin_not_allowed',
  'destination_not_allowed',
  'no_route',
]);
export type JumpProblem = z.infer<typeof JumpProblem>;

/** What a route beats the other routes of a plan at. */
export const JumpRouteBest = z.enum(['jumps', 'fuel', 'fatigue', 'wait']);
export type JumpRouteBest = z.infer<typeof JumpRouteBest>;

export const JumpRouteDto = z.object({
  legs: z.array(JumpLegDto),
  jumps: z.number().int(),
  gates: z.number().int(),
  ansiblex: z.number().int(),
  /** Light years jumped. */
  ly: z.number(),
  fuel: z.number().int(),
  bridgeFuel: z.number().int().nullable(),
  /** Waiting between legs (minutes); gate travel is not counted. */
  waitMinutes: z.number(),
  fatigueMinutes: z.number(),
  activationMinutes: z.number(),
  /** Things the pilot should know, one sentence each. */
  notes: z.array(z.string()),
  /** What this route beats the plan's other routes at: fewest jumps, least fuel, ... */
  best: z.array(JumpRouteBest).default([]),
});
export type JumpRouteDto = z.infer<typeof JumpRouteDto>;

export const JumpPlanDto = z.object({
  ship: JumpShipDto,
  /** Range with the given Jump Drive Calibration. */
  rangeLy: z.number(),
  /** The recommended route: fewest jumps, then fewest light years. */
  route: JumpRouteDto.nullable(),
  /**
   * Other ways, as a maps app offers them: the route with the least fuel or the least fatigue
   * where it differs from the recommended one. Each says what it is better at (`best`).
   */
  alternatives: z.array(JumpRouteDto).default([]),
  problem: z.object({ code: JumpProblem, message: z.string() }).nullable(),
  /** Ansiblex pairs that were left out (too far apart, or not usable by this hull). */
  ignoredAnsiblex: z.array(z.object({ from: EveId, to: EveId, why: z.string() })),
});
export type JumpPlanDto = z.infer<typeof JumpPlanDto>;

/**
 * GET /api/jumps/pilots/:characterId: one of my characters' jump skills and fatigue from ESI, to
 * fill the planner (the opt-in extra `jumps`: `esi-skills.read_skills.v1` and
 * `esi-characters.read_fatigue.v1`).
 */
export const JumpPilotDto = z.object({
  characterId: EveId,
  /** Active levels (an alpha clone's are capped); null without the scope or an answer from ESI. */
  skills: z.object({ jdc: SkillLevel, jfc: SkillLevel, jf: SkillLevel }).nullable(),
  /** Fatigue left when this was read (minutes, at most 300); null when it is not known. */
  fatigueMinutes: z.number().int().min(0).max(300).nullable(),
  /** When the fatigue runs out (epoch ms); null without fatigue or when it is not known. */
  fatigueExpiresAt: Timestamp.nullable(),
  /** Scopes of the extra the character's grant lacks; linking it again with `jumps` adds them. */
  missingScopes: z.array(z.string()),
  /** Why ESI gave nothing for a part the grant covers, in one sentence; null when it answered. */
  problem: z.string().nullable(),
  checkedAt: Timestamp,
});
export type JumpPilotDto = z.infer<typeof JumpPilotDto>;

/**
 * Whole minutes of fatigue left at `now` for fatigue that runs out at `expiresAt`, rounded up and
 * capped at the 300 minutes fatigue can reach. Fatigue falls a minute per minute, so it is worked
 * out when a route is planned, not when ESI was asked.
 */
export function fatigueMinutesLeft(expiresAt: number | null, now: number): number {
  if (expiresAt === null) return 0;
  return Math.min(300, Math.max(0, Math.ceil((expiresAt - now) / 60_000)));
}

/** Trade hubs whose fuel prices the planner can show: the lowest sell order at the hub station. */
export const JumpFuelHub = z.enum(['jita', 'amarr', 'dodixie', 'rens', 'hek']);
export type JumpFuelHub = z.infer<typeof JumpFuelHub>;

export const JumpFuelPricesQuery = z.object({ hub: JumpFuelHub.default('jita') });

/** GET /api/jumps/fuel-prices: ISK per unit of each isotope at a hub; null with no sell order. */
export const JumpFuelPricesDto = z.object({
  hub: JumpFuelHub,
  /** The hub station's name, e.g. "Jita IV - Moon 4 - Caldari Navy Assembly Plant". */
  station: z.string(),
  prices: z.object({
    helium: z.number().nullable(),
    hydrogen: z.number().nullable(),
    nitrogen: z.number().nullable(),
    oxygen: z.number().nullable(),
  }),
  /** When ESI's answer was read (epoch ms). */
  fetchedAt: Timestamp,
});
export type JumpFuelPricesDto = z.infer<typeof JumpFuelPricesDto>;

/** POST /api/jumps/shares: share a planned route as a link anyone can open. */
/**
 * A freight quote shared with a client: what the carrier asks for the trip (the quote or a price
 * set by hand) and the contract's terms. Such a link shows the route and this, never fuel.
 */
export const JumpShareFreight = z.object({
  /** ISK the carrier asks. */
  price: z.number().min(0).max(1e13),
  cargoM3: z.number().min(0).max(10_000_000).nullable(),
  collateral: z.number().min(0).max(1e13).nullable(),
});
export type JumpShareFreight = z.infer<typeof JumpShareFreight>;

/** The legs of a route as one key (`kind:system,…`): which of the routes planned is meant. */
export function jumpRouteKey(route: Pick<JumpRouteDto, 'legs'>): string {
  return route.legs.map((leg) => `${leg.kind}:${leg.to.id}`).join(',');
}

export const JumpShareRequest = z.object({
  plan: JumpPlanRequest,
  fuelHub: JumpFuelHub.default('jita'),
  /** The route the sharer looked at (`jumpRouteKey`); null: the recommended one. */
  route: z.string().max(4000).nullable().default(null),
  /** Share as a freight quote for a client instead of a route for pilots. */
  freight: JumpShareFreight.nullable().default(null),
});
export type JumpShareRequest = z.input<typeof JumpShareRequest>;

export const JumpShareCreatedDto = z.object({
  /** The link is `/j/<token>`. */
  token: z.string(),
});
export type JumpShareCreatedDto = z.infer<typeof JumpShareCreatedDto>;

/** GET /api/public/jumps/:token: a shared route as anyone sees it, planned again now. */
export const JumpShareViewDto = z.object({
  request: JumpPlanRequest,
  /** The route the sharer looked at; no alternatives. Without fuel for a freight quote. */
  plan: JumpPlanDto,
  /** Set for a freight quote shared with a client. */
  freight: JumpShareFreight.nullable(),
  fuelPrices: JumpFuelPricesDto.nullable(),
  /** The k-space dataset the route was planned on (for the map data). */
  universeVersion: z.string(),
  sharedAt: Timestamp,
});
export type JumpShareViewDto = z.infer<typeof JumpShareViewDto>;

/** What a jump planner's pilot lands at: an NPC station or a kind of Upwell structure. */
export const JumpLandingKind = z.enum(['station', ...DOCK_STRUCTURES]);
export type JumpLandingKind = z.infer<typeof JumpLandingKind>;

/**
 * The route someone is planning (or flying) in the jump planner, kept per account so a reload,
 * another tab or another device opens it again (`/api/accounts/me/jump-route`). The points are EVE
 * system ids; the settings are the planner's own (systems and regions to avoid by name, as it
 * keeps them). The route itself is planned again from this: only the alternative picked is kept.
 */
export const JumpPlannerRouteDto = z.object({
  /** `jump`: a ship with a jump drive; `travel`: any ship over gates, the chain and holes. */
  mode: z.enum(['jump', 'travel']),
  origin: EveId.nullable(),
  destination: EveId.nullable(),
  /** Stops on the way, in order. */
  stops: z.array(EveId).max(10),
  /** The jump-drive ship by name, as the planner lists it; null: its default. */
  ship: z.string().max(100).nullable(),
  /** The character whose skills and fatigue ESI fills in; null: the main. */
  pilot: EveId.nullable(),
  skills: JumpSkills,
  skillsByHand: z.boolean(),
  avoidSystems: z.array(z.string().max(100)).max(500),
  avoidRegions: z.array(z.string().max(100)).max(100),
  /** Where jumps land (a filter of the route); empty: anywhere. */
  filter: z.array(JumpLandingKind).max(5),
  ansiblex: z.boolean(),
  outlaw: z.boolean(),
  maxFatigue: z.number().int().min(10).max(300).nullable(),
  bridgeTonnes: z.number().min(0).max(100_000_000).nullable(),
  /** The alternative picked (`jumpRouteKey`); null: the recommended route. */
  route: z.string().max(4000).nullable(),
});
export type JumpPlannerRouteDto = z.infer<typeof JumpPlannerRouteDto>;

/** GET and PUT `/api/accounts/me/jump-route`: my saved route, or none. */
export const JumpPlannerSavedDto = z.object({
  route: JumpPlannerRouteDto.nullable(),
  /** When it was saved last; null without one. */
  updatedAt: Timestamp.nullable(),
});
export type JumpPlannerSavedDto = z.infer<typeof JumpPlannerSavedDto>;
