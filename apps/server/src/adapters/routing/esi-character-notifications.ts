import type { Database } from '@darkbeacon/db';
import {
  CHARACTER_NOTIFICATIONS_SCOPE,
  type CharacterNotificationReader,
  type EveNotification,
  type ToldAttacks,
} from '@darkbeacon/routing';
import { esiHeaders } from './esi-structures.js';

const ESI = 'https://esi.evetech.net';

/** A row of ESI `GET /characters/{character_id}/notifications`. */
interface EsiNotification {
  notification_id: number;
  type: string;
  timestamp: string;
  text?: string;
}

/**
 * A character's in-game notifications (scope `esi-characters.read_notifications.v1`, the opt-in
 * extra `notifications`); ESI caches them for 10 minutes.
 */
export class EsiCharacterNotificationReader implements CharacterNotificationReader {
  constructor(
    private readonly options: {
      userAgent: string;
      scopes(characterId: number): Promise<string[]>;
      accessToken(characterId: number): Promise<string | null>;
      fetch?: typeof fetch;
      baseUrl?: string;
    },
  ) {}

  async notifications(characterId: number): Promise<EveNotification[]> {
    if (!(await this.options.scopes(characterId)).includes(CHARACTER_NOTIFICATIONS_SCOPE)) return [];
    const token = await this.options.accessToken(characterId);
    if (!token) throw new Error('No working EVE login');
    const response = await (this.options.fetch ?? fetch)(
      `${this.options.baseUrl ?? ESI}/characters/${characterId}/notifications`,
      { headers: esiHeaders(this.options.userAgent, token), signal: AbortSignal.timeout(15_000) },
    );
    if (!response.ok) throw new Error(`ESI answered ${response.status}`);
    const rows = (await response.json()) as EsiNotification[];
    return rows.flatMap((r) => {
      const timestamp = Date.parse(r.timestamp);
      return Number.isNaN(timestamp)
        ? []
        : [{ notificationId: r.notification_id, type: r.type, timestamp, text: r.text ?? '' }];
    });
  }
}

interface ToldAttackTables {
  routing_structure_attack_notices: { key: string; at: number };
}

/** Attack notifications already told (`routing_structure_attack_notices`). */
export class KyselyToldAttacks implements ToldAttacks {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<ToldAttackTables>();
  }

  async has(key: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('routing_structure_attack_notices')
      .select('key')
      .where('key', '=', key)
      .executeTakeFirst();
    return row !== undefined;
  }

  async add(key: string, at: number): Promise<void> {
    await this.db
      .insertInto('routing_structure_attack_notices')
      .values({ key, at })
      .onConflict((oc) => oc.column('key').doNothing())
      .execute();
  }

  async prune(before: number): Promise<void> {
    await this.db.deleteFrom('routing_structure_attack_notices').where('at', '<', before).execute();
  }
}
