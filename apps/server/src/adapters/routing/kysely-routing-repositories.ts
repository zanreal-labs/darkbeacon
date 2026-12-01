import type { ExpressionBuilder } from 'kysely';
import { bool, json, type Database } from '@darkbeacon/db';
import type {
  AccessStructureCache,
  BridgeRecord,
  BridgeRepository,
  NewBridge,
  PublicStructureRepository,
  PublicStructuresByType,
  RoutingSettingsRepository,
  SearchGroup,
  StructureViewer,
  UpwellStructure,
} from '@darkbeacon/routing';
import type { MapRoutingSettingsDto, RoutePreferencesDto } from '@darkbeacon/shared';

interface BridgeRow {
  id: string;
  map_id: string;
  a: number;
  b: number;
  dangerous: number;
  source: string;
  structure_id: number | null;
  structure_name: string | null;
  owner_corporation_id: number | null;
  owner_alliance_id: number | null;
  created_at: number;
}

export interface RoutingSettingsTables {
  routing_bridges: BridgeRow;
  routing_preferences: { account_id: string; settings: string; updated_at: number };
  routing_map_settings: { map_id: string; settings: string; updated_at: number };
  routing_public_structures: {
    structure_id: number;
    name: string;
    solar_system_id: number;
    type_id: number | null;
    owner_id: number | null;
    read_at: number;
    listed_at: number;
  };
  routing_access_structures: {
    character_id: number;
    structure_id: number;
    name: string;
    solar_system_id: number;
    type_id: number | null;
    owner_id: number | null;
    seen_at: number;
    corporation_id: number | null;
    alliance_id: number | null;
  };
  routing_access_lookups: {
    character_id: number;
    solar_system_id: number;
    looked_at: number;
    corporation_id: number | null;
    alliance_id: number | null;
  };
}

const toRecord = (r: BridgeRow): BridgeRecord => ({
  id: r.id,
  mapId: r.map_id,
  a: Number(r.a),
  b: Number(r.b),
  dangerous: bool.decode(r.dangerous),
  source: r.source === 'esi' ? 'esi' : 'paste',
  structureId: r.structure_id === null ? null : Number(r.structure_id),
  structureName: r.structure_name,
  ownerCorporationId: r.owner_corporation_id === null ? null : Number(r.owner_corporation_id),
  ownerAllianceId: r.owner_alliance_id === null ? null : Number(r.owner_alliance_id),
  createdAt: Number(r.created_at),
});

export class KyselyBridgeRepository implements BridgeRepository {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<RoutingSettingsTables>();
  }

  async list(mapId: string): Promise<BridgeRecord[]> {
    const rows = await this.db
      .selectFrom('routing_bridges')
      .selectAll()
      .where('map_id', '=', mapId)
      .execute();
    return rows.map(toRecord);
  }

  async find(mapId: string, id: string): Promise<BridgeRecord | null> {
    const row = await this.db
      .selectFrom('routing_bridges')
      .selectAll()
      .where('map_id', '=', mapId)
      .where('id', '=', id)
      .executeTakeFirst();
    return row ? toRecord(row) : null;
  }

  async upsert(
    bridges: readonly NewBridge[],
    options: { id(): string; now: number; keepDangerous: boolean },
  ): Promise<{ added: BridgeRecord[]; updated: BridgeRecord[]; known: number }> {
    const added: BridgeRecord[] = [];
    const updated: BridgeRecord[] = [];
    let known = 0;
    const seen = new Set<string>();
    await this.database.transaction(async () => {
      for (const bridge of bridges) {
        const key = `${bridge.mapId}:${bridge.a}:${bridge.b}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const existing = await this.db
          .selectFrom('routing_bridges')
          .selectAll()
          .where('map_id', '=', bridge.mapId)
          .where('a', '=', bridge.a)
          .where('b', '=', bridge.b)
          .executeTakeFirst();
        if (!existing) {
          const row: BridgeRow = {
            id: options.id(),
            map_id: bridge.mapId,
            a: bridge.a,
            b: bridge.b,
            dangerous: bool.encode(bridge.dangerous),
            source: bridge.source,
            structure_id: bridge.structureId,
            structure_name: bridge.structureName,
            owner_corporation_id: bridge.ownerCorporationId,
            owner_alliance_id: bridge.ownerAllianceId,
            created_at: options.now,
          };
          await this.db.insertInto('routing_bridges').values(row).execute();
          added.push(toRecord(row));
          continue;
        }
        known++;
        const before = toRecord(existing);
        const dangerous = options.keepDangerous ? before.dangerous || bridge.dangerous : bridge.dangerous;
        const structureId = bridge.structureId ?? before.structureId;
        const structureName = bridge.structureName ?? before.structureName;
        // Found through ESI, a pasted pair learns its owner; a paste never forgets one.
        const owned = bridge.ownerCorporationId !== null || bridge.ownerAllianceId !== null;
        const ownerCorporationId = owned ? bridge.ownerCorporationId : before.ownerCorporationId;
        const ownerAllianceId = owned ? bridge.ownerAllianceId : before.ownerAllianceId;
        if (
          dangerous === before.dangerous &&
          structureId === before.structureId &&
          structureName === before.structureName &&
          ownerCorporationId === before.ownerCorporationId &&
          ownerAllianceId === before.ownerAllianceId
        )
          continue;
        await this.db
          .updateTable('routing_bridges')
          .set({
            dangerous: bool.encode(dangerous),
            structure_id: structureId,
            structure_name: structureName,
            owner_corporation_id: ownerCorporationId,
            owner_alliance_id: ownerAllianceId,
          })
          .where('id', '=', before.id)
          .execute();
        updated.push({
          ...before,
          dangerous,
          structureId,
          structureName,
          ownerCorporationId,
          ownerAllianceId,
        });
      }
    });
    return { added, updated, known };
  }

  async setDangerous(mapId: string, id: string, dangerous: boolean): Promise<BridgeRecord | null> {
    await this.db
      .updateTable('routing_bridges')
      .set({ dangerous: bool.encode(dangerous) })
      .where('map_id', '=', mapId)
      .where('id', '=', id)
      .execute();
    return this.find(mapId, id);
  }

  async remove(mapId: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db.deleteFrom('routing_bridges').where('map_id', '=', mapId).where('id', 'in', ids).execute();
  }

  async forgetMap(mapId: string): Promise<void> {
    await this.db.deleteFrom('routing_bridges').where('map_id', '=', mapId).execute();
  }
}

export class KyselyRoutingSettingsRepository implements RoutingSettingsRepository {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<RoutingSettingsTables>();
  }

  async preferences(accountId: string): Promise<RoutePreferencesDto | null> {
    const row = await this.db
      .selectFrom('routing_preferences')
      .select('settings')
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    return json.decode<RoutePreferencesDto>(row?.settings);
  }

  async setPreferences(accountId: string, preferences: RoutePreferencesDto, now: number): Promise<void> {
    const settings = json.encode(preferences);
    await this.db
      .insertInto('routing_preferences')
      .values({ account_id: accountId, settings, updated_at: now })
      .onConflict((oc) => oc.column('account_id').doUpdateSet({ settings, updated_at: now }))
      .execute();
  }

  async mapSettings(mapId: string): Promise<MapRoutingSettingsDto | null> {
    const row = await this.db
      .selectFrom('routing_map_settings')
      .select('settings')
      .where('map_id', '=', mapId)
      .executeTakeFirst();
    return json.decode<MapRoutingSettingsDto>(row?.settings);
  }

  async setMapSettings(mapId: string, value: MapRoutingSettingsDto, now: number): Promise<void> {
    const settings = json.encode(value);
    await this.db
      .insertInto('routing_map_settings')
      .values({ map_id: mapId, settings, updated_at: now })
      .onConflict((oc) => oc.column('map_id').doUpdateSet({ settings, updated_at: now }))
      .execute();
  }

  async forgetMap(mapId: string): Promise<void> {
    await this.db.deleteFrom('routing_map_settings').where('map_id', '=', mapId).execute();
  }
}

/** Rows per statement: well under SQLite's variable limit (seven columns a row). */
const CHUNK = 400;

function chunks<T>(items: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** The shared catalogue of public Upwell structures (`routing_public_structures`). */
export class KyselyPublicStructureRepository implements PublicStructureRepository, PublicStructuresByType {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<RoutingSettingsTables>();
  }

  async inSystems(solarSystemIds: readonly number[]): Promise<UpwellStructure[]> {
    if (solarSystemIds.length === 0) return [];
    const rows = await this.db
      .selectFrom('routing_public_structures')
      .select(['structure_id', 'name', 'solar_system_id', 'type_id', 'owner_id'])
      .where('solar_system_id', 'in', [...solarSystemIds])
      .execute();
    return rows.map((r) => ({
      structureId: Number(r.structure_id),
      name: r.name,
      solarSystemId: Number(r.solar_system_id),
      typeId: r.type_id === null ? null : Number(r.type_id),
      ownerCorporationId: r.owner_id === null ? null : Number(r.owner_id),
    }));
  }

  async systemsWith(typeIds: readonly number[]): Promise<Array<{ solarSystemId: number; typeId: number }>> {
    if (typeIds.length === 0) return [];
    const rows = await this.db
      .selectFrom('routing_public_structures')
      .select(['solar_system_id', 'type_id'])
      .distinct()
      .where('type_id', 'in', [...typeIds])
      .execute();
    return rows.flatMap((r) =>
      r.type_id === null ? [] : [{ solarSystemId: Number(r.solar_system_id), typeId: Number(r.type_id) }],
    );
  }

  async readTimes(): Promise<Map<number, number>> {
    const rows = await this.db
      .selectFrom('routing_public_structures')
      .select(['structure_id', 'read_at'])
      .execute();
    return new Map(rows.map((r) => [Number(r.structure_id), Number(r.read_at)]));
  }

  async save(structures: readonly UpwellStructure[], readAt: number): Promise<void> {
    if (structures.length === 0) return;
    await this.database.transaction(async () => {
      for (const part of chunks(structures)) {
        await this.db
          .insertInto('routing_public_structures')
          .values(
            part.map((s) => ({
              structure_id: s.structureId,
              name: s.name,
              solar_system_id: s.solarSystemId,
              type_id: s.typeId,
              owner_id: s.ownerCorporationId,
              read_at: readAt,
              listed_at: readAt,
            })),
          )
          .onConflict((oc) =>
            oc.column('structure_id').doUpdateSet((eb) => ({
              name: eb.ref('excluded.name'),
              solar_system_id: eb.ref('excluded.solar_system_id'),
              type_id: eb.ref('excluded.type_id'),
              owner_id: eb.ref('excluded.owner_id'),
              read_at: eb.ref('excluded.read_at'),
            })),
          )
          .execute();
      }
    });
  }

  async remove(structureIds: readonly number[]): Promise<void> {
    for (const part of chunks(structureIds)) {
      await this.db.deleteFrom('routing_public_structures').where('structure_id', 'in', part).execute();
    }
  }

  async markListed(now: number): Promise<void> {
    await this.db.updateTable('routing_public_structures').set({ listed_at: now }).execute();
  }

  async listedAt(): Promise<number | null> {
    const row = await this.db
      .selectFrom('routing_public_structures')
      .select((eb) => eb.fn.max('listed_at').as('at'))
      .executeTakeFirst();
    return row?.at === null || row?.at === undefined ? null : Number(row.at);
  }
}

/**
 * What characters' structure searches found, per character and system (`routing_access_structures`),
 * and when each searched (`routing_access_lookups`), with the corporation and alliance it searched
 * for: a viewer reads its own characters' rows and those of its corporations and alliances.
 */
export class KyselyAccessStructureCache implements AccessStructureCache {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<RoutingSettingsTables>();
  }

  async replace(
    characterId: number,
    solarSystemId: number,
    structures: readonly UpwellStructure[],
    seenAt: number,
    group: SearchGroup = { corporationId: null, allianceId: null },
  ): Promise<void> {
    const here = structures.filter((s) => s.solarSystemId === solarSystemId);
    const owner = { corporation_id: group.corporationId, alliance_id: group.allianceId };
    await this.database.transaction(async () => {
      await this.db
        .insertInto('routing_access_lookups')
        .values({ character_id: characterId, solar_system_id: solarSystemId, looked_at: seenAt, ...owner })
        .onConflict((oc) =>
          oc.columns(['character_id', 'solar_system_id']).doUpdateSet({ looked_at: seenAt, ...owner }),
        )
        .execute();
      await this.db
        .deleteFrom('routing_access_structures')
        .where('character_id', '=', characterId)
        .where('solar_system_id', '=', solarSystemId)
        .execute();
      for (const part of chunks(here)) {
        await this.db
          .insertInto('routing_access_structures')
          .values(
            part.map((s) => ({
              character_id: characterId,
              structure_id: s.structureId,
              name: s.name,
              solar_system_id: s.solarSystemId,
              type_id: s.typeId,
              owner_id: s.ownerCorporationId,
              seen_at: seenAt,
              ...owner,
            })),
          )
          // A structure is in one system; one that moved (never in EVE) keeps its newest place.
          .onConflict((oc) =>
            oc.columns(['character_id', 'structure_id']).doUpdateSet((eb) => ({
              name: eb.ref('excluded.name'),
              solar_system_id: eb.ref('excluded.solar_system_id'),
              type_id: eb.ref('excluded.type_id'),
              owner_id: eb.ref('excluded.owner_id'),
              seen_at: eb.ref('excluded.seen_at'),
              corporation_id: eb.ref('excluded.corporation_id'),
              alliance_id: eb.ref('excluded.alliance_id'),
            })),
          )
          .execute();
      }
    });
  }

  async lookedUp(
    viewer: StructureViewer,
    solarSystemIds: readonly number[],
    since: number,
  ): Promise<number[]> {
    if (!reads(viewer) || solarSystemIds.length === 0) return [];
    const found = new Set<number>();
    for (const part of chunks(solarSystemIds, 500)) {
      const rows = await this.db
        .selectFrom('routing_access_lookups')
        .select('solar_system_id')
        .where((eb) => readable(eb, viewer))
        .where('solar_system_id', 'in', [...part])
        .where('looked_at', '>=', since)
        .execute();
      for (const r of rows) found.add(Number(r.solar_system_id));
    }
    return [...found];
  }

  async inSystems(viewer: StructureViewer, solarSystemIds: readonly number[]): Promise<UpwellStructure[]> {
    if (!reads(viewer) || solarSystemIds.length === 0) return [];
    const out: UpwellStructure[] = [];
    for (const part of chunks(solarSystemIds, 500)) {
      const rows = await this.db
        .selectFrom('routing_access_structures')
        .select(['structure_id', 'name', 'solar_system_id', 'type_id', 'owner_id'])
        .where((eb) => readable(eb, viewer))
        .where('solar_system_id', 'in', [...part])
        .execute();
      out.push(
        ...rows.map((r) => ({
          structureId: Number(r.structure_id),
          name: r.name,
          solarSystemId: Number(r.solar_system_id),
          typeId: r.type_id === null ? null : Number(r.type_id),
          ownerCorporationId: r.owner_id === null ? null : Number(r.owner_id),
        })),
      );
    }
    return out;
  }

  async systemsWith(
    viewer: StructureViewer,
    typeIds: readonly number[],
  ): Promise<Array<{ solarSystemId: number; typeId: number }>> {
    if (!reads(viewer) || typeIds.length === 0) return [];
    const rows = await this.db
      .selectFrom('routing_access_structures')
      .select(['solar_system_id', 'type_id'])
      .distinct()
      .where((eb) => readable(eb, viewer))
      .where('type_id', 'in', [...typeIds])
      .execute();
    return rows.map((r) => ({ solarSystemId: Number(r.solar_system_id), typeId: Number(r.type_id) }));
  }
}

/** A viewer reads something: it has characters, corporations or alliances. */
const reads = (v: StructureViewer) =>
  v.characterIds.length + v.corporationIds.length + v.allianceIds.length > 0;

/** Rows of the viewer's characters, corporations or alliances. */
function readable(
  eb: ExpressionBuilder<RoutingSettingsTables, 'routing_access_structures' | 'routing_access_lookups'>,
  viewer: StructureViewer,
) {
  const any = [];
  if (viewer.characterIds.length > 0) any.push(eb('character_id', 'in', [...viewer.characterIds]));
  if (viewer.corporationIds.length > 0) any.push(eb('corporation_id', 'in', [...viewer.corporationIds]));
  if (viewer.allianceIds.length > 0) any.push(eb('alliance_id', 'in', [...viewer.allianceIds]));
  return eb.or(any);
}
