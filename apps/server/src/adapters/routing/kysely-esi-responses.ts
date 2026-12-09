import type { Database } from '@darkbeacon/db';

/** One ESI answer as kept: whose login asked, for which URL, with its ETag and Expires. */
export interface StoredEsiResponse {
  /** The character whose login asked; 0 for a public answer. */
  characterId: number;
  url: string;
  body: string;
  etag: string | null;
  expiresAt: number;
  checkedAt: number;
}

/** ESI answers kept between requests and restarts (structure searches and reads). */
export interface EsiResponseStore {
  get(characterId: number, url: string): Promise<StoredEsiResponse | null>;
  save(response: StoredEsiResponse): Promise<void>;
  /** Forgets answers that expired before `before`; returns how many. */
  prune(before: number): Promise<number>;
}

interface Tables {
  routing_esi_responses: {
    character_id: number;
    url: string;
    body: string;
    etag: string | null;
    expires_at: number;
    checked_at: number;
  };
}

export class KyselyEsiResponseStore implements EsiResponseStore {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<Tables>();
  }

  async get(characterId: number, url: string): Promise<StoredEsiResponse | null> {
    const row = await this.db
      .selectFrom('routing_esi_responses')
      .selectAll()
      .where('character_id', '=', characterId)
      .where('url', '=', url)
      .executeTakeFirst();
    return row
      ? {
          characterId: Number(row.character_id),
          url: row.url,
          body: row.body,
          etag: row.etag,
          expiresAt: Number(row.expires_at),
          checkedAt: Number(row.checked_at),
        }
      : null;
  }

  async save(response: StoredEsiResponse): Promise<void> {
    const values = {
      character_id: response.characterId,
      url: response.url,
      body: response.body,
      etag: response.etag,
      expires_at: response.expiresAt,
      checked_at: response.checkedAt,
    };
    await this.db
      .insertInto('routing_esi_responses')
      .values(values)
      .onConflict((oc) =>
        oc.columns(['character_id', 'url']).doUpdateSet({
          body: values.body,
          etag: values.etag,
          expires_at: values.expires_at,
          checked_at: values.checked_at,
        }),
      )
      .execute();
  }

  async prune(before: number): Promise<number> {
    const result = await this.db
      .deleteFrom('routing_esi_responses')
      .where('expires_at', '<', before)
      .executeTakeFirst();
    return Number(result.numDeletedRows ?? 0);
  }
}
