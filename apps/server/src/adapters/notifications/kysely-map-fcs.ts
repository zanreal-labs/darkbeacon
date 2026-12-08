import type { Database } from '@darkbeacon/db';
import type { MapFcRepository } from '@darkbeacon/notifications';
import type { MapFcDto, MapFcSubjectKind } from '@darkbeacon/shared';

interface FcTables {
  notification_map_fc: {
    map_id: string;
    subject_kind: string;
    subject_id: string;
    name: string;
    added_at: number | string;
  };
  eve_character: { id: number | string; account_id: string };
}

/** Rows of `notification_map_fc`: a map's FCs. */
export class KyselyMapFcRepository implements MapFcRepository {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<FcTables>();
  }

  async list(mapId: string): Promise<MapFcDto[]> {
    const rows = await this.db
      .selectFrom('notification_map_fc')
      .selectAll()
      .where('map_id', '=', mapId)
      .orderBy('name')
      .execute();
    return rows.map((r) => ({
      mapId: r.map_id,
      subjectKind: r.subject_kind as MapFcSubjectKind,
      subjectId: r.subject_id,
      name: r.name,
      addedAt: Number(r.added_at),
    }));
  }

  async add(fc: MapFcDto): Promise<void> {
    await this.db
      .insertInto('notification_map_fc')
      .values({
        map_id: fc.mapId,
        subject_kind: fc.subjectKind,
        subject_id: fc.subjectId,
        name: fc.name,
        added_at: fc.addedAt,
      })
      .onConflict((oc) => oc.columns(['map_id', 'subject_kind', 'subject_id']).doUpdateSet({ name: fc.name }))
      .execute();
  }

  async remove(mapId: string, subjectKind: MapFcSubjectKind, subjectId: string): Promise<void> {
    await this.db
      .deleteFrom('notification_map_fc')
      .where('map_id', '=', mapId)
      .where('subject_kind', '=', subjectKind)
      .where('subject_id', '=', subjectId)
      .execute();
  }
}

/** The EVE characters linked to an account. */
export function charactersOfAccount(database: Database) {
  return async (accountId: string): Promise<number[]> => {
    const rows = await database
      .db<FcTables>()
      .selectFrom('eve_character')
      .select('id')
      .where('account_id', '=', accountId)
      .execute();
    return rows.map((r) => Number(r.id));
  };
}
