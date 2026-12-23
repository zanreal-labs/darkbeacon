import { z } from 'zod';
import { MapRole } from './access.js';
import { AuthorDto } from './authors.js';
import { StarterAccessRule } from './access-rules.js';
import { AutoMapRulesDto } from './auto-map.js';
import { BookmarkNumbering, BookmarkTemplate } from './bookmarks.js';
import { EveId, Id, Timestamp } from './common.js';
import { PingRoles } from './notifications.js';
import { MapViewDto } from './views.js';
import { SiteAlerts } from './site-checks.js';

export const MapScope = z.enum(['wormhole', 'high', 'low', 'null', 'pochven']);
export type MapScope = z.infer<typeof MapScope>;

export const MapSettings = z.object({
  /** Which kinds of space auto-mapping adds. */
  scopes: z.array(MapScope).default(['wormhole']),
  /** Default bookmark label template of the map (see `bookmarks.ts`); absent means `{sig}`. */
  bookmarkTemplate: BookmarkTemplate.optional(),
  /** How `{n}` numbers wormholes (see `bookmarks.ts`); absent means found order, gaps kept. */
  bookmarkNumbering: BookmarkNumbering.optional(),
  /**
   * Signatures nobody changed for this many days are removed (as in Wanderer); 0 keeps them.
   * Absent means `DEFAULT_SIGNATURE_RETENTION_DAYS`.
   */
  signatureRetentionDays: z.number().int().min(0).max(365).optional(),
  /**
   * Lazy delete: scanner results are removed `SIGNATURE_LAZY_DELETE_HOURS` after they were last
   * pasted or changed (by the sweeper; a paste or a Wanderer sync that still has one counts as
   * seeing it again), unless they lead through a connection on the map. Custom entries stay.
   * Absent means on.
   */
  signatureLazyDelete: z.boolean().optional(),
  /**
   * Wanderer's "only tracked characters": nobody opens the map until every character of theirs
   * that may be tracked here is tracked. Absent: off.
   */
  onlyTrackedCharacters: z.boolean().optional(),
  /** Wanderer's `restrict_offline_showing`: offline characters are shown to managers and up only. */
  offlineForManagersOnly: z.boolean().optional(),
  /**
   * Who may copy systems off this map and paste systems onto it (the lowest role). Absent: viewers
   * copy, members paste.
   */
  clipboard: z.object({ copy: MapRole, paste: MapRole }).optional(),
  /** Excluded systems, the gate rule and bridge typing of auto-mapping; absent: the defaults. */
  autoMap: AutoMapRulesDto.optional(),
  /** Who may ping the map, and send strategic pings (admins set it). Absent: every member. */
  pings: PingRoles.optional(),
  /**
   * Sites everyone on the map hears about (admins set it): part of a site's name each
   * ("Rampant Drone Fabricator"). A matching site scanned on the map raises a notification (kind
   * `site`) for the bell and Discord's Site alerts. Absent: none.
   */
  siteAlerts: SiteAlerts.optional(),
});
export type MapSettings = z.infer<typeof MapSettings>;

export const DEFAULT_SIGNATURE_RETENTION_DAYS = 14;

/** How long after it was last pasted or changed a signature goes when the map's lazy delete is on. */
export const SIGNATURE_LAZY_DELETE_HOURS = 24;

export const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'expected #rrggbb');

/**
 * A **Tag** of the map (Staging, Sites, Hostile, Exit): a named, coloured marker with a description,
 * set on systems through `MapSystemDto.labelIds`. Called "labels" in the data for history's sake;
 * everything users see says Tags (see docs/decisions.md).
 */
export const LabelDto = z.object({
  id: Id,
  name: z.string().trim().min(1).max(32),
  color: Color,
  description: z.string().max(500).default(''),
});
export type LabelDto = z.infer<typeof LabelDto>;

/**
 * A **Label** of the map (WH1, WH2, A, B...): a short neutral text marker, as in Wanderer, set on
 * systems through `MapSystemDto.systemLabelIds`. Managers keep the list; the description says what
 * a short name stands for.
 */
export const SystemLabelDto = z.object({
  id: Id,
  name: z.string().trim().min(1).max(8),
  description: z.string().trim().max(120).default(''),
});
export type SystemLabelDto = z.infer<typeof SystemLabelDto>;

/** The Labels every new map starts with. Ids are only unique within a map, so they can be fixed. */
export const DEFAULT_SYSTEM_LABELS: readonly SystemLabelDto[] = [
  { id: 'wh1', name: 'WH1', description: '' },
  { id: 'wh2', name: 'WH2', description: '' },
  { id: 'wh3', name: 'WH3', description: '' },
];

/**
 * The Tags every new map starts with (existing maps gain the ones they lack by name in migration
 * `mapping/0600_default_tags`). Ids are only unique within a map, so they can be fixed. Colours are
 * muted mid-tones, like the status borders, so they read on the light and the dark canvas alike.
 */
export const DEFAULT_TAGS: readonly LabelDto[] = [
  {
    id: 'staging',
    name: 'Staging',
    color: '#5a9bbd',
    description: 'Where the fleet forms up and ships wait.',
  },
  {
    id: 'sites',
    name: 'Sites',
    color: '#6a9f5b',
    description: 'Combat, relic, data or gas sites worth running.',
  },
  {
    id: 'hostile',
    name: 'Hostile',
    color: '#c45c5c',
    description: 'Hostiles live or were seen here. Scout first.',
  },
  { id: 'exit', name: 'Exit', color: '#8a93a3', description: 'A way out to known space.' },
  { id: 'home', name: 'Home', color: '#4ea39a', description: 'Our home hole.' },
  { id: 'farm', name: 'Farm', color: '#c3994a', description: 'A system we farm regularly.' },
  { id: 'fleet', name: 'Fleet', color: '#9583cc', description: 'Our fleet is here or heading here.' },
];

/** Longest custom label of a system: a word, like "bait" or "scout". */
export const CUSTOM_LABEL_MAX = 16;

export const Slug = z
  .string()
  .min(2)
  .max(48)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lowercase letters, digits and dashes');

/**
 * `standard`: a map of its own systems (it may merge shared maps too); `composite`: a map with no
 * objects of its own that merges other maps (an alliance chain). Absent means `standard`.
 */
/**
 * `hub`: a map the server keeps for every account, read-only: EVE-Scout's Thera and Turnur holes,
 * and Pochven.
 */
export const MapKind = z.enum(['standard', 'composite', 'hub']);
export type MapKind = z.infer<typeof MapKind>;
/** The name of the hub map with all of Pochven; the other hub maps are EVE-Scout's. */
export const POCHVEN_MAP = 'Pochven';

/** Longest map description. */
export const MAP_DESCRIPTION_MAX = 1000;
const MapDescription = z.string().trim().max(MAP_DESCRIPTION_MAX);

/** Longest message of the day. */
export const MAP_MOTD_MAX = 2000;

export const MapDto = z.object({
  id: Id,
  slug: Slug,
  name: z.string(),
  /** What the map is for, shown in the list of maps; absent when empty. */
  description: z.string().optional(),
  /**
   * The message of the day: Markdown everyone on the map sees when they open it (the in-game
   * channel, links); absent when empty.
   */
  motd: z.string().optional(),
  kind: MapKind.optional(),
  ownerAccountId: Id,
  settings: MapSettings,
  /** The map's Tags. */
  labels: z.array(LabelDto),
  /** The map's Labels (WH1, WH2...). */
  systemLabels: z.array(SystemLabelDto),
  /** The map's published views (saved layouts of the map screen); absent while it has none. */
  views: z.array(MapViewDto).optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** Set while the map is deleted but can still be restored (instance admins only see it then). */
  deletedAt: Timestamp.nullable().optional(),
  /**
   * True when the caller is an instance admin viewing the map with no access rule of their own:
   * read-only, and recorded in the instance audit. Absent otherwise.
   */
  adminView: z.literal(true).optional(),
});
export type MapDto = z.infer<typeof MapDto>;

/** GET /api/maps item: a map plus the caller's effective role. */
export const MapSummaryDto = MapDto.pick({
  id: true,
  slug: true,
  name: true,
  description: true,
  kind: true,
}).extend({
  role: MapRole.exclude(['blocked']),
});
export type MapSummaryDto = z.infer<typeof MapSummaryDto>;

export const CreateMapRequest = z.object({
  name: z.string().trim().min(1).max(64),
  slug: Slug.optional(),
  kind: MapKind.optional(),
  description: MapDescription.optional(),
  /** A first access rule for the creator's own corporation or alliance. */
  starterRule: StarterAccessRule.optional(),
});
export type CreateMapRequest = z.infer<typeof CreateMapRequest>;

export const UpdateMapRequest = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  slug: Slug.optional(),
  /** An empty string clears it. */
  description: MapDescription.optional(),
  settings: MapSettings.partial().optional(),
});
export type UpdateMapRequest = z.infer<typeof UpdateMapRequest>;

/** PUT /api/maps/:mapId/motd sets the message of the day (manager+); an empty string clears it. */
export const SetMapMotdRequest = z.object({ motd: z.string().trim().max(MAP_MOTD_MAX) });
export type SetMapMotdRequest = z.infer<typeof SetMapMotdRequest>;

/** The message of the day as it now is ('' for none). */
export const MapMotdDto = z.object({ motd: z.string() });
export type MapMotdDto = z.infer<typeof MapMotdDto>;

/** PUT /api/maps/:mapId/labels replaces the whole list of Tags (manager+). */
export const SetLabelsRequest = z.object({ labels: z.array(LabelDto).max(64) });
export type SetLabelsRequest = z.infer<typeof SetLabelsRequest>;

/** PUT /api/maps/:mapId/system-labels replaces the whole list of Labels, in order (manager+). */
export const SetSystemLabelsRequest = z.object({ systemLabels: z.array(SystemLabelDto).max(32) });
export type SetSystemLabelsRequest = z.infer<typeof SetSystemLabelsRequest>;

/**
 * Where a merged object comes from: the maps holding it and whose write is newest. Only on maps that
 * merge others; names come from `MapSnapshot.sources`.
 */
export const ProvenanceDto = z.object({
  /** Source ids (`MapSourceDto.id`) holding the object, in source order. */
  sources: z.array(Id),
  /** The source whose change is the newest, and when it was made. */
  updatedBy: Id,
  updatedAt: Timestamp,
  /** True when a read-write source (or the map itself) holds it, so its editors may change it. */
  writable: z.boolean(),
});
export type ProvenanceDto = z.infer<typeof ProvenanceDto>;

/**
 * Where a lock of a merged object is held: `here` on the map itself (a composite's own lock, or
 * the map's own objects), `source` only on maps it merges. Only on maps that merge others.
 */
export const LockedBy = z.enum(['here', 'source']);
export type LockedBy = z.infer<typeof LockedBy>;

/** A merged map holding a lock: the source id (`MapSourceDto.id`) and its name. */
export const LockHolderDto = z.object({ sourceId: Id, name: z.string() });
export type LockHolderDto = z.infer<typeof LockHolderDto>;

export const Position = z.object({ x: z.number().finite(), y: z.number().finite() });
export type Position = z.infer<typeof Position>;

export const SystemStatus = z.enum([
  'unknown',
  'home',
  'friendly',
  'empty',
  'occupied',
  'warning',
  'hostile',
  'target',
]);
export type SystemStatus = z.infer<typeof SystemStatus>;

/** A solar system placed on a map. Identified by (mapId, solarSystemId). */
export const MapSystemDto = z.object({
  mapId: Id,
  solarSystemId: EveId,
  position: Position,
  customName: z.string().nullable(),
  temporaryName: z.string().nullable(),
  /** Free-text tag of old; kept for compatibility, no longer shown or edited (Tags replace it). */
  tag: z.string().nullable(),
  status: SystemStatus,
  /** Markdown. */
  description: z.string(),
  /** The system's Tags (ids of `MapDto.labels`). */
  labelIds: z.array(Id),
  /** The system's Labels (ids of `MapDto.systemLabels`). */
  systemLabelIds: z.array(Id),
  /** One free-text label of the system ("bait"), shown after its Labels; null for none. */
  customLabel: z.string().nullable(),
  /** On a merged map: locked here or on any map it merges. */
  locked: z.boolean(),
  /** On maps that merge others, while locked: where the lock is held (`here` wins). */
  lockedBy: LockedBy.optional(),
  /** On maps that merge others: the merged maps that lock it (they alone may unlock it there). */
  lockedOn: z.array(LockHolderDto).optional(),
  /** Hidden systems keep their intel; nothing routes to them. */
  visible: z.boolean(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** On maps that merge other maps only. */
  provenance: ProvenanceDto.optional(),
});
export type MapSystemDto = z.infer<typeof MapSystemDto>;

/**
 * Adds (or restores) a system. Without `position` the server places it by the map's placement rule:
 * next to `near` (the system it was reached from, say the selected one) when that is on the map,
 * else as near `around` as it is free (the middle of the viewer's screen, as a node's corner).
 */
export const AddSystemRequest = z.object({
  solarSystemId: EveId,
  position: Position.optional(),
  near: EveId.optional(),
  around: Position.optional(),
  /**
   * On a map that merges others (a composite): keep the system on this map only, as its own,
   * instead of adding it to the map new systems go to. Ignored elsewhere.
   */
  here: z.boolean().optional(),
});
export type AddSystemRequest = z.infer<typeof AddSystemRequest>;

export const UpdateSystemRequest = z
  .object({
    position: Position,
    customName: z.string().trim().max(64).nullable(),
    temporaryName: z.string().trim().max(64).nullable(),
    tag: z.string().trim().max(16).nullable(),
    status: SystemStatus,
    description: z.string().max(10_000),
    labelIds: z.array(Id).max(16),
    systemLabelIds: z.array(Id).max(32),
    customLabel: z.string().trim().max(CUSTOM_LABEL_MAX).nullable(),
    locked: z.boolean(),
    visible: z.boolean(),
  })
  .partial();
export type UpdateSystemRequest = z.infer<typeof UpdateSystemRequest>;

/** POST /api/maps/:mapId/systems/positions: batch move after a drag. */
export const MoveSystemsRequest = z.object({
  positions: z
    .array(z.object({ solarSystemId: EveId, x: z.number().finite(), y: z.number().finite() }))
    .min(1),
});
export type MoveSystemsRequest = z.infer<typeof MoveSystemsRequest>;

/** Tidying the chain: `apply: false` only says what it would do. */
export const TidyChainRequest = z.object({ apply: z.boolean().default(false) });
export type TidyChainRequest = z.input<typeof TidyChainRequest>;

/** What tidying the chain hides (systems off the wormhole chain) and how many systems it moves. */
export const TidyChainDto = z.object({
  hidden: z.array(EveId),
  /** Off the chain but kept: an active ping points at them. */
  kept: z.array(EveId),
  moved: z.number().int(),
});
export type TidyChainDto = z.infer<typeof TidyChainDto>;

export const ConnectionType = z.enum(['wormhole', 'gate', 'bridge']);
export type ConnectionType = z.infer<typeof ConnectionType>;
/** `eol`: less than 4 hours of life left. */
export const TimeStatus = z.enum(['normal', 'eol']);
export type TimeStatus = z.infer<typeof TimeStatus>;
/** In-game: fresh > 50 %, reduced 10-50 %, critical < 10 % of mass left. */
export const MassStatus = z.enum(['fresh', 'reduced', 'critical']);
export type MassStatus = z.infer<typeof MassStatus>;
/**
 * Largest ship class that fits, from the max jump mass: small = frigates and destroyers (5 000 t),
 * medium = up to battlecruisers and industrials (62 000 t), large = battleships (375 000-410 000 t),
 * xlarge = freighters (1 000 000 t), capital = capitals (2 000 000 t).
 */
export const ShipSize = z.enum(['small', 'medium', 'large', 'xlarge', 'capital']);
export type ShipSize = z.infer<typeof ShipSize>;
export const Bubbled = z.enum(['none', 'source', 'target', 'both']);
export type Bubbled = z.infer<typeof Bubbled>;

/**
 * How much life a hole had left when someone looked: "less than N hours". `1h` and `4h` are end of
 * life; `4.5h` is the whole life of small holes; `16h`, `24h` and `48h` are the lifetimes of the
 * longer-lived holes (48 h only for a few C6 statics). The same marks Wanderer offers, plus
 * `expired`: the game's "Expired, closure imminent", no time left at all.
 */
export const LifetimeMark = z.enum(['1h', '4h', '4.5h', '16h', '24h', '48h', 'expired']);
export type LifetimeMark = z.infer<typeof LifetimeMark>;
export const LIFETIME_MARK_HOURS: Record<LifetimeMark, number> = {
  '1h': 1,
  '4h': 4,
  '4.5h': 4.5,
  '16h': 16,
  '24h': 24,
  '48h': 48,
  expired: 0,
};

/**
 * A hole's life as the game's Show Info words it ("Reliable Lifetime"): less than a day, less
 * than 4 hours, less than an hour, expired (closure imminent). The game says nothing else, so a
 * hole nobody marked is `day`.
 */
export const GameLifetime = z.enum(['day', '4h', '1h', 'expired']);
export type GameLifetime = z.infer<typeof GameLifetime>;

export const GAME_LIFETIME_LABEL: Record<GameLifetime, string> = {
  day: 'Less than 1 day remaining',
  '4h': 'Less than 4 hours remaining',
  '1h': 'Less than 1 hour remaining',
  expired: 'Expired, closure imminent',
};

export const GAME_LIFETIME_SHORT: Record<GameLifetime, string> = {
  day: '< 1 day',
  '4h': '< 4 h',
  '1h': '< 1 h',
  expired: 'Expired',
};

/** The game's "Mass Stability" for each mass status. */
export const GAME_MASS_LABEL: Record<z.infer<typeof MassStatus>, string> = {
  fresh: 'More than 50% remaining',
  reduced: 'Less than 50% remaining',
  critical: 'Less than 10% remaining',
};

export const GAME_MASS_SHORT: Record<z.infer<typeof MassStatus>, string> = {
  fresh: '> 50%',
  reduced: '< 50%',
  critical: '< 10%',
};

const LIFE_HOUR = 60 * 60 * 1000;

/**
 * What the game would say of a connection now: from its EOL mark (EOL lasts at most 4 hours from
 * `eolAt`) and its lifetime mark (at most the mark's hours from when it was set), whichever leaves
 * less.
 */
export function gameLifetime(
  c: {
    timeStatus: z.infer<typeof TimeStatus>;
    eolAt: number | null;
    lifetime?: { mark: LifetimeMark; at: number } | null;
  },
  now: number,
): GameLifetime {
  if (c.lifetime?.mark === 'expired') return 'expired';
  const left: number[] = [];
  // EOL with no known time (older records): under 4 hours, no telling how far under.
  if (c.timeStatus === 'eol') left.push(c.eolAt === null ? 4 * LIFE_HOUR : c.eolAt + 4 * LIFE_HOUR - now);
  if (c.lifetime) left.push(c.lifetime.at + LIFETIME_MARK_HOURS[c.lifetime.mark] * LIFE_HOUR - now);
  if (left.length === 0) return 'day';
  const least = Math.min(...left);
  if (least <= 0) return 'expired';
  if (least <= LIFE_HOUR) return '1h';
  if (least <= 4 * LIFE_HOUR) return '4h';
  return 'day';
}

/** The change that marks a connection with a game lifetime: EOL and a lifetime mark together. */
export function gameLifetimePatch(state: GameLifetime): {
  timeStatus: z.infer<typeof TimeStatus>;
  lifetime: LifetimeMark | null;
} {
  switch (state) {
    case 'day':
      return { timeStatus: 'normal', lifetime: null };
    case '4h':
      return { timeStatus: 'eol', lifetime: null };
    case '1h':
      return { timeStatus: 'eol', lifetime: '1h' };
    case 'expired':
      return { timeStatus: 'eol', lifetime: 'expired' };
  }
}

/** When a connection's lifetime was marked and with what: it expires before `at` + the mark's hours. */
export const ConnectionLifetimeDto = z.object({ mark: LifetimeMark, at: Timestamp });
export type ConnectionLifetimeDto = z.infer<typeof ConnectionLifetimeDto>;

/** Longest connection note. */
export const CONNECTION_NOTE_MAX = 2000;

export const ConnectionDto = z.object({
  id: Id,
  mapId: Id,
  source: EveId,
  target: EveId,
  type: ConnectionType,
  timeStatus: TimeStatus,
  massStatus: MassStatus,
  shipSize: ShipSize,
  massSaved: z.boolean(),
  dangerous: z.boolean(),
  bubbled: Bubbled,
  /** When the connection was marked EOL, null otherwise. */
  eolAt: Timestamp.nullable(),
  /**
   * When the mass status was last set, null while it was never changed. Mass estimates count
   * passages from then on. Optional: connections from before it existed lack it.
   */
  massStatusAt: Timestamp.nullable().optional(),
  /**
   * `{n}` of a wormhole: its number among the wormholes out of `bookmarkParent`, the system it is
   * reached from in the chain. Kept by the server, the same for everyone; null for stargates and
   * bridges. Optional: connections from before numbering lack it.
   */
  bookmarkNumber: z.number().int().positive().nullable().optional(),
  bookmarkParent: EveId.nullable().optional(),
  /**
   * Locked connections are changed and removed by managers only, never by auto-mapping. Absent
   * means unlocked.
   */
  locked: z.boolean().optional(),
  /** On maps that merge others, while locked: where the lock is held (`here` wins). */
  lockedBy: LockedBy.optional(),
  /** On maps that merge others: the merged maps that lock it (their managers change it). */
  lockedOn: z.array(LockHolderDto).optional(),
  /** Free text about the hole (who rolled it, what is behind it). Absent means none. */
  note: z.string().max(CONNECTION_NOTE_MAX).optional(),
  /** Someone is rolling it (closing it on purpose). Absent means not. */
  rolling: z.boolean().optional(),
  /** The last lifetime mark ("less than 16 h left") and when it was set; absent or null: none. */
  lifetime: ConnectionLifetimeDto.nullable().optional(),
  /**
   * The accounts that asked to be told when it turns end of life or critical mass (Notify when
   * EOL in its menu): each gets it in their own bell, and as a Discord direct message with Discord
   * linked; no channel gets it. Kept on its map; absent means nobody.
   */
  notifyEolBy: z.array(Id).optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** On maps that merge other maps only. */
  provenance: ProvenanceDto.optional(),
});
export type ConnectionDto = z.infer<typeof ConnectionDto>;

export const AddConnectionRequest = z.object({
  source: EveId,
  target: EveId,
  type: ConnectionType.optional(),
});
export type AddConnectionRequest = z.infer<typeof AddConnectionRequest>;

export const UpdateConnectionRequest = ConnectionDto.pick({
  type: true,
  timeStatus: true,
  massStatus: true,
  shipSize: true,
  massSaved: true,
  dangerous: true,
  bubbled: true,
})
  .extend({
    /** Managers only. */
    locked: z.boolean(),
    note: z.string().max(CONNECTION_NOTE_MAX),
    rolling: z.boolean(),
    /** A new mark is stamped with the time it was set; null clears it. */
    lifetime: LifetimeMark.nullable(),
    /** The caller's own Notify when EOL: true adds them to `notifyEolBy`, false takes them off. */
    notifyEol: z.boolean(),
  })
  .partial();
export type UpdateConnectionRequest = z.infer<typeof UpdateConnectionRequest>;

export const SignatureGroup = z.enum(['unknown', 'wormhole', 'combat', 'relic', 'data', 'gas', 'ore']);
export type SignatureGroup = z.infer<typeof SignatureGroup>;

/** In-game signature id such as `ABC-123`. */
export const SignatureEveId = z.string().regex(/^[A-Z]{3}-\d{3}$/, 'expected ABC-123');

/**
 * Where a K162 or another type with several destinations (C729) leads, as the scanning pilot set
 * it: one class, or a group when only the hole's size tells (`c1_c2_c3`: small, `c4_c5`: medium).
 */
export const SignatureDestination = z.enum([
  'hs',
  'ls',
  'ns',
  'c1',
  'c2',
  'c3',
  'c4',
  'c5',
  'c6',
  'c13',
  'thera',
  'pochven',
  'c1_c2_c3',
  'c4_c5',
]);
export type SignatureDestination = z.infer<typeof SignatureDestination>;

/** The id of a custom entry (one someone wrote, not the scanner's): any short text. */
export const CustomSignatureId = z.string().trim().min(1).max(32);

/** True when `id` is a scanner id (`ABC-123`). */
export function isScannerSignatureId(id: string): boolean {
  return /^[A-Z]{3}-\d{3}$/.test(id);
}

/**
 * What a scan result is: a cosmic signature (probed down), a cosmic anomaly (on the scanner at
 * once) or anything else the scanner lists (ships, structures, deployables, drones).
 */
export const SignatureKind = z.enum(['signature', 'anomaly', 'other']);
export type SignatureKind = z.infer<typeof SignatureKind>;

export const SignatureDto = z.object({
  id: Id,
  mapId: Id,
  solarSystemId: EveId,
  /** `ABC-123`, or any short text for a custom entry. */
  eveId: z.string().min(1).max(32),
  group: SignatureGroup,
  /** Wormhole type code (e.g. `B274`) or site type. */
  type: z.string().nullable(),
  name: z.string().nullable(),
  /** Markdown. */
  description: z.string(),
  connectionId: Id.nullable(),
  /** Absent means a cosmic signature. */
  kind: SignatureKind.optional(),
  /** Someone wrote it (its id need not be the scanner's). Absent means false. */
  custom: z.boolean().optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** On maps that merge other maps only. */
  provenance: ProvenanceDto.optional(),
  // Optional below: signatures (and events) from before these fields existed lack them.
  /** A wormhole's temporary name; given to the system it leads to when it is linked. */
  tempName: z.string().nullable().optional(),
  /** Where a K162 or C729 leads (see SignatureDestination). */
  destination: SignatureDestination.nullable().optional(),
  /**
   * Lifetime and mass the pilot saw on the hole. Given to the connection when the signature is
   * linked (and whenever they change while it is); null when nobody said.
   */
  timeStatus: TimeStatus.nullable().optional(),
  massStatus: MassStatus.nullable().optional(),
  /** The hole is inside a warp disruption bubble. */
  bubbled: z.boolean().optional(),
  /** Who added it, and who changed it last. */
  createdBy: AuthorDto.nullable().optional(),
  updatedBy: AuthorDto.nullable().optional(),
  /**
   * When a probe scanner paste last listed it without changing anything: it keeps the signature
   * alive for the sweep but is not a change, so `updatedAt` and `updatedBy` stay. Absent until such
   * a paste.
   */
  seenAt: Timestamp.nullable().optional(),
});
export type SignatureDto = z.infer<typeof SignatureDto>;

const SignatureFields = {
  tempName: z.string().trim().max(64).nullable(),
  destination: SignatureDestination.nullable(),
  timeStatus: TimeStatus.nullable(),
  massStatus: MassStatus.nullable(),
  bubbled: z.boolean(),
};

export const AddSignatureRequest = z
  .object({
    eveId: CustomSignatureId,
    group: SignatureGroup.optional(),
    type: z.string().trim().max(64).nullable().optional(),
    name: z.string().trim().max(128).nullable().optional(),
    description: z.string().max(2000).optional(),
    kind: SignatureKind.optional(),
    /** A custom entry: its id may be any short text. */
    custom: z.boolean().optional(),
    ...z.object(SignatureFields).partial().shape,
  })
  .refine((r) => r.custom === true || isScannerSignatureId(r.eveId), {
    message: 'expected ABC-123 (or mark the entry as custom)',
    path: ['eveId'],
  });
export type AddSignatureRequest = z.infer<typeof AddSignatureRequest>;

export const UpdateSignatureRequest = z
  .object({
    /** Checked against the entry: scanner entries keep `ABC-123` ids. */
    eveId: CustomSignatureId,
    group: SignatureGroup,
    kind: SignatureKind,
    type: z.string().trim().max(64).nullable(),
    name: z.string().trim().max(128).nullable(),
    description: z.string().max(2000),
    connectionId: Id.nullable(),
    ...SignatureFields,
  })
  .partial();
export type UpdateSignatureRequest = z.infer<typeof UpdateSignatureRequest>;

/**
 * POST /api/maps/:mapId/systems/:solarSystemId/signatures/remove (member+): removes several
 * signatures at once and returns them as they were, so they can be put back (`restore`).
 * `withConnections` also removes the connections they lead through; `backLinks` also removes the
 * signature on the far side that leads back, when it is the only one.
 */
export const RemoveSignaturesRequest = z.object({
  ids: z.array(Id).min(1).max(500),
  withConnections: z.boolean().optional(),
  backLinks: z.boolean().optional(),
});
export type RemoveSignaturesRequest = z.infer<typeof RemoveSignaturesRequest>;

export const RemovedSignaturesDto = z.object({
  /** Every signature removed, the far-side ones included. */
  signatures: z.array(SignatureDto),
  /** Connections removed with them. */
  connectionIds: z.array(Id),
});
export type RemovedSignaturesDto = z.infer<typeof RemovedSignaturesDto>;

/**
 * POST /api/maps/:mapId/signatures/restore (member+): puts removed signatures back as they were
 * (an undo). Signatures whose code is in use again in their system are skipped; links to
 * connections that are gone are dropped. The id and author are the ones this map recorded when it
 * removed the signature; one it has no such record of comes back as a new signature of the caller.
 */
export const RestoreSignaturesRequest = z.object({ signatures: z.array(SignatureDto).min(1).max(500) });
export type RestoreSignaturesRequest = z.infer<typeof RestoreSignaturesRequest>;

/** Paste from the in-game probe scanner. `replace` also removes signatures missing from the paste. */
export const PasteSignaturesRequest = z.object({
  text: z.string().max(100_000),
  mode: z.enum(['merge', 'replace']).default('merge'),
});
export type PasteSignaturesRequest = z.infer<typeof PasteSignaturesRequest>;

export const PasteSignaturesResult = z.object({
  added: z.number().int(),
  updated: z.number().int(),
  removed: z.number().int(),
  /** Lines the parser did not understand. */
  skipped: z.array(z.string()),
  /** The signatures `replace` removed, as they were (for an undo). */
  removedSignatures: z.array(SignatureDto).optional(),
});
export type PasteSignaturesResult = z.infer<typeof PasteSignaturesResult>;
