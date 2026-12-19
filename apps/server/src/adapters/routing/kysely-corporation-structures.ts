import { json, type Database } from '@darkbeacon/db';
import type {
  CorporationStructure,
  CorporationStructureRepository,
  StructureAlertState,
  ToldState,
} from '@darkbeacon/routing';
import type { StructureStatusDto } from '@darkbeacon/shared';

interface CorporationStructureTables {
  routing_corporation_structures: {
    corporation_id: number;
    structure_id: number;
    name: string;
    solar_system_id: number;
    type_id: number | null;
    owner_id: number;
    status: string;
    read_at: number;
  };
  routing_corporation_structure_reads: { corporation_id: number; read_at: number };
  routing_structure_alerts: {
    structure_id: number;
    trouble: string | null;
    fuel_expires: number | null;
    at: number;
  };
}

/** Rows per insert: well under SQLite's bound-parameter limit. */
const CHUNK = 100;

/**
 * My corporations' structures with fuel, state and timers (`routing_corporation_structures`), and
 * when each corporation was last read (`routing_corporation_structure_reads`).
 */
export class KyselyCorporationStructureRepository implements CorporationStructureRepository {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<CorporationStructureTables>();
  }

  async replace(
    corporationId: number,
    structures: readonly CorporationStructure[],
    readAt: number,
  ): Promise<void> {
    await this.database.transaction(async () => {
      await this.db
        .deleteFrom('routing_corporation_structures')
        .where('corporation_id', '=', corporationId)
        .execute();
      for (let i = 0; i < structures.length; i += CHUNK) {
        await this.db
          .insertInto('routing_corporation_structures')
          .values(
            structures.slice(i, i + CHUNK).map((s) => ({
              corporation_id: corporationId,
              structure_id: s.structureId,
              name: s.name,
              solar_system_id: s.solarSystemId,
              type_id: s.typeId,
              owner_id: s.ownerCorporationId,
              status: json.encode(s.status),
              read_at: readAt,
            })),
          )
          .execute();
      }
      await this.db
        .insertInto('routing_corporation_structure_reads')
        .values({ corporation_id: corporationId, read_at: readAt })
        .onConflict((oc) => oc.column('corporation_id').doUpdateSet({ read_at: readAt }))
        .execute();
    });
  }

  async readTimes(corporationIds: readonly number[]): Promise<Map<number, number>> {
    if (corporationIds.length === 0) return new Map();
    const rows = await this.db
      .selectFrom('routing_corporation_structure_reads')
      .select(['corporation_id', 'read_at'])
      .where('corporation_id', 'in', [...corporationIds])
      .execute();
    return new Map(rows.map((r) => [Number(r.corporation_id), Number(r.read_at)]));
  }

  async ofCorporations(
    corporationIds: readonly number[],
    solarSystemIds?: readonly number[],
  ): Promise<CorporationStructure[]> {
    if (corporationIds.length === 0 || solarSystemIds?.length === 0) return [];
    let query = this.db
      .selectFrom('routing_corporation_structures')
      .selectAll()
      .where('corporation_id', 'in', [...corporationIds]);
    if (solarSystemIds) query = query.where('solar_system_id', 'in', [...solarSystemIds]);
    return this.decode(await query.orderBy('name').execute());
  }

  async inSystems(solarSystemIds: readonly number[]): Promise<CorporationStructure[]> {
    if (solarSystemIds.length === 0) return [];
    const rows = await this.db
      .selectFrom('routing_corporation_structures')
      .selectAll()
      .where('solar_system_id', 'in', [...solarSystemIds])
      .orderBy('name')
      .orderBy('structure_id')
      .execute();
    return this.decode(rows);
  }

  async all(): Promise<CorporationStructure[]> {
    return this.decode(
      await this.db
        .selectFrom('routing_corporation_structures')
        .selectAll()
        .orderBy('structure_id')
        .execute(),
    );
  }

  private decode(
    rows: CorporationStructureTables['routing_corporation_structures'][],
  ): CorporationStructure[] {
    return rows.flatMap((r) => {
      const status = json.decode<StructureStatusDto>(r.status);
      // A status that does not decode is left out until the next read replaces it.
      if (!status) return [];
      return [
        {
          structureId: Number(r.structure_id),
          name: r.name,
          solarSystemId: Number(r.solar_system_id),
          typeId: r.type_id === null ? null : Number(r.type_id),
          ownerCorporationId: Number(r.owner_id),
          status,
        },
      ];
    });
  }
}

/** What the bell last said about each structure (`routing_structure_alerts`). */
export class KyselyStructureAlertState implements StructureAlertState {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<CorporationStructureTables>();
  }

  async all(): Promise<Map<number, ToldState>> {
    const rows = await this.db
      .selectFrom('routing_structure_alerts')
      .select(['structure_id', 'trouble', 'fuel_expires'])
      .execute();
    return new Map(
      rows.map((r) => [
        Number(r.structure_id),
        { key: r.trouble, fuelExpires: r.fuel_expires === null ? null : Number(r.fuel_expires) },
      ]),
    );
  }

  async set(structureId: number, state: ToldState, at: number): Promise<void> {
    const row = { trouble: state.key, fuel_expires: state.fuelExpires, at };
    await this.db
      .insertInto('routing_structure_alerts')
      .values({ structure_id: structureId, ...row })
      .onConflict((oc) => oc.column('structure_id').doUpdateSet(row))
      .execute();
  }

  async forget(structureIds: readonly number[]): Promise<void> {
    for (let i = 0; i < structureIds.length; i += CHUNK)
      await this.db
        .deleteFrom('routing_structure_alerts')
        .where('structure_id', 'in', [...structureIds.slice(i, i + CHUNK)])
        .execute();
  }
}
