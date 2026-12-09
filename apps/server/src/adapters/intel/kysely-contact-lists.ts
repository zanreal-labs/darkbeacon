import { json, type Database } from '@darkbeacon/db';
import type {
  ContactListStore,
  ContactOwner,
  ContactOwnerKind,
  ContactPage,
  StoredContactList,
} from '@darkbeacon/intel';

export interface ContactListTables {
  intel_contact_lists: {
    owner_kind: string;
    owner_id: number;
    pages: string;
    checked_at: number;
    expires_at: number;
  };
}

/** Owners per statement: well under SQLite's variable limit. */
const CHUNK = 200;

/** Contact lists (standings) kept in the database, so a restart does not ask ESI again. */
export class KyselyContactListStore implements ContactListStore {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<ContactListTables>();
  }

  async lists(owners: readonly ContactOwner[]): Promise<StoredContactList[]> {
    const result: StoredContactList[] = [];
    for (const kind of ['character', 'corporation', 'alliance'] as const) {
      const ids = [...new Set(owners.filter((o) => o.kind === kind).map((o) => o.id))];
      for (let i = 0; i < ids.length; i += CHUNK) {
        const rows = await this.db
          .selectFrom('intel_contact_lists')
          .selectAll()
          .where('owner_kind', '=', kind)
          .where('owner_id', 'in', ids.slice(i, i + CHUNK))
          .execute();
        for (const row of rows) {
          result.push({
            kind,
            id: Number(row.owner_id),
            pages: json.decode<ContactPage[]>(row.pages) ?? [],
            checkedAt: Number(row.checked_at),
            expiresAt: Number(row.expires_at),
          });
        }
      }
    }
    return result;
  }

  async save(list: StoredContactList): Promise<void> {
    const values = {
      owner_kind: list.kind,
      owner_id: list.id,
      pages: json.encode(list.pages),
      checked_at: list.checkedAt,
      expires_at: list.expiresAt,
    };
    await this.db
      .insertInto('intel_contact_lists')
      .values(values)
      .onConflict((oc) =>
        oc.columns(['owner_kind', 'owner_id']).doUpdateSet({
          pages: values.pages,
          checked_at: values.checked_at,
          expires_at: values.expires_at,
        }),
      )
      .execute();
  }

  async owners(): Promise<ContactOwner[]> {
    const rows = await this.db.selectFrom('intel_contact_lists').select(['owner_kind', 'owner_id']).execute();
    return rows.map((r) => ({ kind: r.owner_kind as ContactOwnerKind, id: Number(r.owner_id) }));
  }

  async remove(owners: readonly ContactOwner[]): Promise<void> {
    for (const kind of ['character', 'corporation', 'alliance'] as const) {
      const ids = owners.filter((o) => o.kind === kind).map((o) => o.id);
      for (let i = 0; i < ids.length; i += CHUNK) {
        await this.db
          .deleteFrom('intel_contact_lists')
          .where('owner_kind', '=', kind)
          .where('owner_id', 'in', ids.slice(i, i + CHUNK))
          .execute();
      }
    }
  }
}
