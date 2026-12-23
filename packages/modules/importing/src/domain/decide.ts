import type { AccessRuleDto, ConnectionDto, MapRole, MapSystemDto, SignatureDto } from '@darkbeacon/shared';
import type { PlannedAccessRule } from './acl.js';
import { mergeFields, same, type FieldConflict } from './merge.js';
import type { PlannedConnection, PlannedSignature, PlannedSystem } from './translate.js';

export type SystemWrite = Partial<
  Pick<
    MapSystemDto,
    | 'position'
    | 'customName'
    | 'temporaryName'
    | 'status'
    | 'description'
    | 'labelIds'
    | 'systemLabelIds'
    | 'customLabel'
    | 'locked'
    | 'visible'
  >
>;

export type ConnectionWrite = Partial<
  Pick<
    ConnectionDto,
    | 'type'
    | 'timeStatus'
    | 'massStatus'
    | 'shipSize'
    | 'dangerous'
    | 'bubbled'
    | 'eolAt'
    | 'massStatusAt'
    | 'locked'
    | 'note'
    | 'lifetime'
  >
>;

export type SignatureWrite = Partial<
  Pick<SignatureDto, 'group' | 'type' | 'name' | 'description' | 'connectionId' | 'kind' | 'custom'>
>;

/**
 * Where an object linked to an import came from: `created` by that import (it brought the object
 * onto the map), or `native` (it was on the map already, made by people, auto-mapping or another
 * source, and the import only matched it). Links from before origins were kept have none.
 */
export type LinkOrigin = 'created' | 'native';

/**
 * Whose an object on the map is, as one import source sees it:
 * - `imported`: that source created it and it is still the same record (same id);
 * - `native`: made on the map (or by anything else); the import never changes or removes it;
 * - `legacy`: linked before origins were kept; the import may follow Wanderer's changes on fields
 *   nobody changed here, but never removes it.
 */
export type Ownership = 'imported' | 'native' | 'legacy';

export function ownership(
  link: { localId: string; origin?: LinkOrigin | null } | undefined,
  localId: string | undefined,
): Ownership {
  if (!link || localId === undefined || link.localId !== localId) return 'native';
  if (link.origin === 'created') return 'imported';
  if (link.origin === 'native') return 'native';
  return 'legacy';
}

/** The origin a link keeps for an object of this ownership. */
function originOf(owner: Ownership): LinkOrigin | null {
  return owner === 'imported' ? 'created' : owner === 'native' ? 'native' : null;
}

const NATIVE_WHY = 'Made on this map; the import leaves it as it is';

/** What to do with one imported object. `written` is what Wanderer has, kept as the next base. */
export interface Decision<W> {
  action: 'create' | 'update' | 'unchanged' | 'skip';
  write: W;
  written: W;
  conflicts: FieldConflict[];
  /** The origin the object's link gets (null: a link from before origins, left without one). */
  origin: LinkOrigin | null;
  /** Why it is skipped. */
  reason?: string;
}

const SYSTEM_FIELDS = [
  'position',
  'customName',
  'temporaryName',
  'status',
  'description',
  'labelIds',
  'systemLabelIds',
  'customLabel',
  'locked',
  'visible',
] as const;

export interface SystemOptions {
  removeMissing: boolean;
  /**
   * When the import last wrote the system (its link): a system nobody changed here since then
   * may follow Wanderer hiding it. Moves only when the import writes, never on a pull that
   * changed nothing.
   */
  importedAt?: number | null;
  /** Whose the system is (see `ownership`); by default native without a base, legacy with one. */
  owner?: Ownership;
  /** Wanderer connects it through a hole never removed here (see `reconnectedSystems`). */
  reconnected?: boolean;
}

/**
 * A system: created as Wanderer has it, or merged field by field (see `mergeFields`) when the
 * import created it, the map's value winning where both sides changed a field. A system made on
 * the map is never changed or hidden by an import. A system that is not on the map (hidden) is
 * the import's to show, unless it was taken off here while Wanderer kept showing it; a hole of it
 * that was never removed here brings it back all the same. One the import created and Wanderer hid is hidden only when removals were
 * asked for, it is not locked and nobody changed it here since the import last wrote it; shown
 * again here after the import hid it, it is the map's own from then on.
 */
export function decideSystem(
  planned: PlannedSystem,
  here: MapSystemDto | undefined,
  base: SystemWrite | null,
  labelIds: ReadonlyMap<string, string>,
  options: SystemOptions,
  /** The map's id of each planned Label id (by name); unknown ones are left out. */
  systemLabelIds: ReadonlyMap<string, string> = new Map(),
): Decision<SystemWrite> {
  const wanderer: Required<SystemWrite> = {
    position: planned.fields.position,
    customName: planned.fields.customName,
    temporaryName: planned.fields.temporaryName,
    status: planned.fields.status,
    description: planned.fields.description,
    labelIds: planned.fields.labelKeys.map((k) => labelIds.get(k)).filter((id): id is string => !!id),
    systemLabelIds: planned.fields.systemLabelIds
      .map((id) => systemLabelIds.get(id))
      .filter((id): id is string => !!id),
    customLabel: planned.fields.customLabel,
    locked: planned.fields.locked,
    visible: planned.fields.visible,
  };
  if (!here)
    return { action: 'create', write: wanderer, written: wanderer, conflicts: [], origin: 'created' };
  let owner = options.owner ?? (base ? 'legacy' : 'native');
  const blank = (field: keyof SystemWrite & string, value: unknown) =>
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0) ||
    (field === 'status' && value === 'unknown') ||
    (field === 'locked' && value === false) ||
    // A hidden system here is shown when Wanderer shows it; Wanderer hiding one is a removal.
    (field === 'visible' && value === false);

  if (!here.visible) {
    if (!wanderer.visible) return unchanged(wanderer, [], originOf(owner));
    if (owner !== 'imported' || options.reconnected) {
      // Taken off the map here while Wanderer kept showing it: it stays off.
      if (base?.visible === true && !options.reconnected) return unchanged(wanderer, [], originOf(owner));
      // Not on the map: Wanderer brings it, where Wanderer has it, filling what the hidden
      // record lacks and keeping what it has.
      const { patch } = mergeFields<SystemWrite>({
        here: pick(here, SYSTEM_FIELDS),
        wanderer,
        base: null,
        hereAt: here.updatedAt,
        wandererAt: planned.remoteUpdatedAt,
        fields: SYSTEM_FIELDS,
        blank,
        hereWins: true,
      });
      return outcome({ ...patch, visible: true, position: wanderer.position }, wanderer, [], 'created');
    }
  }

  const importedAt = options.importedAt ?? null;
  // The import hid it (or Wanderer had it hidden) and someone put it on the map since: theirs now.
  if (
    owner === 'imported' &&
    here.visible &&
    !wanderer.visible &&
    base?.visible === false &&
    (importedAt === null || here.updatedAt > importedAt)
  )
    owner = 'native';
  if (owner === 'native')
    return unchanged(
      wanderer,
      nativeConflicts(pick(here, SYSTEM_FIELDS), wanderer, SYSTEM_FIELDS, blank),
      'native',
    );

  const protect: Partial<Record<keyof SystemWrite, string>> = {};
  if (here.locked) protect.position = 'The system is locked here';
  if (here.visible && !wanderer.visible && !options.removeMissing)
    protect.visible = 'Wanderer took it off its map; removals were not asked for';
  const { patch, conflicts } = mergeFields<SystemWrite>({
    here: pick(here, SYSTEM_FIELDS),
    wanderer,
    base: base ? { ...wanderer, ...base } : null,
    hereAt: here.updatedAt,
    wandererAt: planned.remoteUpdatedAt,
    fields: SYSTEM_FIELDS,
    joined: ['description', 'labelIds', 'systemLabelIds'],
    protect,
    blank,
    hereWins: true,
  });
  // Wanderer hid it: a removal, of a system this import created only. An earlier pull without
  // removals kept it shown here while taking Wanderer's hidden as the base, so the merge sees no
  // change; hide it all the same, unless it is locked or someone changed it here since the import
  // last wrote it (a pilot's jump shows it again).
  if (
    owner === 'imported' &&
    options.removeMissing &&
    here.visible &&
    !wanderer.visible &&
    !here.locked &&
    importedAt !== null &&
    here.updatedAt <= importedAt
  )
    patch.visible = false;
  return outcome(patch, wanderer, conflicts, originOf(owner));
}

const CONNECTION_FIELDS = [
  'type',
  'timeStatus',
  'massStatus',
  'shipSize',
  'dangerous',
  'bubbled',
  'locked',
  'note',
  'lifetime',
] as const;

const connectionBlank = (field: string, value: unknown) =>
  (field === 'timeStatus' && value === 'normal') ||
  (field === 'massStatus' && value === 'fresh') ||
  (field === 'dangerous' && value === false) ||
  (field === 'bubbled' && value === 'none') ||
  (field === 'locked' && value === false) ||
  (field === 'note' && value === '') ||
  (field === 'lifetime' && value === null);

/**
 * A connection: created with Wanderer's states and times, or, when the import created it, merged.
 * Default states (normal, fresh, not dangerous, no bubble) count as blank, so Wanderer marking a
 * hole EOL or critical fills them in, but Wanderer's default never clears a mark made here
 * (unless Wanderer changed it since the last import and this side did not). A connection made on
 * the map is left as it is.
 */
export function decideConnection(
  planned: PlannedConnection,
  here: ConnectionDto | undefined,
  base: ConnectionWrite | null,
  owner: Ownership = base ? 'legacy' : 'native',
): Decision<ConnectionWrite> {
  const wanderer: Required<ConnectionWrite> = { ...planned.fields };
  if (!here)
    return { action: 'create', write: wanderer, written: wanderer, conflicts: [], origin: 'created' };
  // Fields a connection here may lack read as their defaults.
  const mine: ConnectionWrite = {
    ...pick(here, CONNECTION_FIELDS),
    locked: here.locked ?? false,
    note: here.note ?? '',
    lifetime: here.lifetime ?? null,
  };
  if (owner === 'native')
    return unchanged(wanderer, nativeConflicts(mine, wanderer, CONNECTION_FIELDS, connectionBlank), 'native');
  const { patch, conflicts } = mergeFields<ConnectionWrite>({
    here: mine,
    wanderer,
    base: base ? { ...wanderer, ...base } : null,
    hereAt: here.updatedAt,
    wandererAt: planned.remoteUpdatedAt,
    fields: CONNECTION_FIELDS,
    joined: ['note'],
    blank: connectionBlank,
    hereWins: true,
  });
  if (patch.timeStatus === 'eol') patch.eolAt = wanderer.eolAt;
  if (patch.timeStatus === 'normal') patch.eolAt = null;
  if (patch.massStatus !== undefined) patch.massStatusAt = wanderer.massStatusAt;
  return outcome(patch, wanderer, conflicts, originOf(owner));
}

const SIGNATURE_FIELDS = ['group', 'type', 'name', 'description', 'connectionId', 'kind', 'custom'] as const;

const signatureBlank = (field: string, value: unknown) =>
  value === null ||
  value === '' ||
  (field === 'group' && value === 'unknown') ||
  (field === 'custom' && value === false);

/**
 * A signature: created, or, when the import created it, merged (notes joined, a link here never
 * cut by Wanderer). One scanned on the map is left as it is.
 */
export function decideSignature(
  planned: PlannedSignature,
  here: SignatureDto | undefined,
  base: SignatureWrite | null,
  connectionId: string | null,
  owner: Ownership = base ? 'legacy' : 'native',
): Decision<SignatureWrite> {
  const wanderer: Required<SignatureWrite> = { ...planned.fields, connectionId };
  if (!here)
    return { action: 'create', write: wanderer, written: wanderer, conflicts: [], origin: 'created' };
  const mine: SignatureWrite = {
    ...pick(here, SIGNATURE_FIELDS),
    kind: here.kind ?? 'signature',
    custom: here.custom ?? false,
  };
  if (owner === 'native')
    return unchanged(wanderer, nativeConflicts(mine, wanderer, SIGNATURE_FIELDS, signatureBlank), 'native');
  const { patch, conflicts } = mergeFields<SignatureWrite>({
    here: mine,
    wanderer,
    base: base ? { ...wanderer, ...base } : null,
    hereAt: here.updatedAt,
    wandererAt: planned.remoteUpdatedAt,
    fields: SIGNATURE_FIELDS,
    joined: ['description'],
    protect: here.connectionId ? { connectionId: 'Linked here' } : {},
    blank: signatureBlank,
    hereWins: true,
  });
  // A link makes it a wormhole; the use case does the same.
  if (patch.connectionId) delete patch.group;
  return outcome(patch, wanderer, conflicts, originOf(owner));
}

/** Where Wanderer has its own value for an object made here: kept here, for the preview. */
function nativeConflicts<T extends object>(
  here: T,
  wanderer: T,
  fields: ReadonlyArray<keyof T & string>,
  blank: (field: keyof T & string, value: unknown) => boolean,
): FieldConflict[] {
  const out: FieldConflict[] = [];
  for (const field of fields) {
    // Where it stands is the map's layout, not something two sides disagree on.
    if (field === 'position') continue;
    const h = here[field];
    const w = wanderer[field];
    if (same(h, w) || blank(field, w)) continue;
    out.push({ field, here: h, wanderer: w, keeps: 'here', why: NATIVE_WHY });
  }
  return out;
}

function unchanged<W>(wanderer: W, conflicts: FieldConflict[], origin: LinkOrigin | null): Decision<W> {
  return { action: 'unchanged', write: {} as W, written: wanderer, conflicts, origin };
}

/** A signature deleted on the map: when, and whether the sweeper let it expire. */
export interface SignatureTombstone {
  deletedAt: number;
  /**
   * Present when the sweeper let it expire (lazy delete, retention) instead of someone deleting
   * it: when it was last seen or changed, which the expiry counted from (null: not known).
   */
  expiredFrom?: number | null;
}

/**
 * Whether a signature Wanderer still has stays deleted on the map:
 * - deleted on purpose (by someone, a paste's "remove missing", an earlier removal of an import):
 *   while Wanderer has not changed it since the deletion; one Wanderer changed since (scanned
 *   again, edited) comes back, one whose change time Wanderer did not give stays deleted;
 * - expired by the sweeper: only while Wanderer has not seen it since the moment the expiry
 *   counted from (`seenAt`: Wanderer's own `updated_at`, null when it gave none). A signature
 *   Wanderer saw later comes back with Wanderer's times, and the sweeper judges it again; one it
 *   did not see since stays out, so the two do not take turns removing and adding it.
 */
export function removedHere(
  planned: Pick<PlannedSignature, 'key' | 'remoteUpdatedAt'> & { seenAt?: number | null },
  here: ReadonlyMap<string, unknown>,
  tombstones: ReadonlyMap<string, SignatureTombstone>,
): boolean {
  if (here.has(planned.key)) return false;
  const tombstone = tombstones.get(planned.key);
  if (tombstone === undefined) return false;
  if (tombstone.expiredFrom !== undefined) {
    const seenAt = planned.seenAt ?? null;
    if (seenAt === null) return true;
    return tombstone.expiredFrom !== null && seenAt <= tombstone.expiredFrom;
  }
  return planned.remoteUpdatedAt === null || planned.remoteUpdatedAt <= tombstone.deletedAt;
}

/**
 * An access rule: added when the map has none for the subject. One the import added before and
 * nobody changed since follows Wanderer's role; any other rule here is kept.
 */
export function decideAccess(
  planned: PlannedAccessRule,
  here: AccessRuleDto | undefined,
  base: { role: MapRole; ruleId: string } | null,
): { action: 'create' | 'replace' | 'unchanged'; conflict: FieldConflict | null } {
  if (!here) return { action: 'create', conflict: null };
  if (here.role === planned.role) return { action: 'unchanged', conflict: null };
  if (base && base.ruleId === here.id && base.role === here.role)
    return { action: 'replace', conflict: null };
  return {
    action: 'unchanged',
    conflict: {
      field: 'role',
      here: here.role,
      wanderer: planned.role,
      keeps: 'here',
      why: 'The map has its own rule for them',
    },
  };
}

function outcome<W>(
  patch: Partial<W>,
  wanderer: W,
  conflicts: FieldConflict[],
  origin: LinkOrigin | null,
): Decision<W> {
  const changed = Object.keys(patch).length > 0;
  return {
    action: changed ? 'update' : 'unchanged',
    write: patch as W,
    written: wanderer,
    conflicts,
    origin,
  };
}

function pick<T extends object, K extends keyof T>(value: T, keys: readonly K[]): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of keys) out[key] = value[key];
  return out;
}
