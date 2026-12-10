import type { DiscordNotifyKind, PluginDatabase } from '@darkbeacon/plugin-sdk';
import type { Embed } from './describe.js';
import {
  readSettings,
  UNKNOWN_CHANNEL,
  type Destination,
  type LegacySettings,
  type LegacyTarget,
  type StoredSettings,
} from './settings.js';

interface Tables {
  discord_notify_config: {
    map_id: string;
    /** `StoredSettings` as JSON: the switch, quiet hours and the notifications. */
    settings: string;
    /**
     * Before notifications: the one channel (sealed), its label, server and who connected it.
     * Now the first notification's, for what reads them (telemetry counts maps by `target`).
     */
    target: string | null;
    target_label: string | null;
    updated_at: number;
    guild_id: string | null;
    bound_by: string | null;
  };
  discord_notify_outbox: {
    id: string;
    map_id: string;
    kind: string;
    mention: number;
    /** A Discord user to mention (way-home watches); null for the rest. */
    mention_user: string | null;
    /** The notification it goes to (migration 0004); null: queued before notifications. */
    destination: string | null;
    embed: string;
    status: string;
    attempts: number;
    created_at: number;
    next_attempt_at: number;
    /** The same news is queued once per map (a kill, a notification); null: no key. */
    dedup_key: string | null;
  };
  discord_notify_status: {
    map_id: string;
    last_sent_at: number | null;
    last_error: string | null;
    last_error_at: number | null;
    /** Why posting is held up (the bot left the server, the binding is no longer allowed). */
    blocked: string | null;
    /** When the binding was last checked with Discord. */
    verified_at: number | null;
  };
  discord_notify_memory: { map_id: string; key: string; value: string };
}

/** Where one message goes, opened: the webhook URL only ever leaves the database sealed. */
export type Target =
  { kind: 'webhook'; url: string } | { kind: 'channel'; guildId: string; channelId: string };

export interface MapConfig {
  mapId: string;
  settings: StoredSettings;
  /** Kept as settings from before notifications: saved again in the new shape at start. */
  legacy?: boolean;
}

export interface OutboxRow {
  id: string;
  mapId: string;
  kind: DiscordNotifyKind;
  mention: boolean;
  /** The one Discord user this message mentions (way-home watches), or null. */
  mentionUser: string | null;
  /** The notification (`Destination.id`) it goes to; null: queued before notifications. */
  destination: string | null;
  embed: Embed;
  /** The same news goes once to each channel (`<channel>|kill:<id>`, `<channel>|notification:<id>`). */
  dedupKey?: string | null;
  attempts: number;
  createdAt: number;
  nextAttemptAt: number;
}

export interface Secrets {
  seal(text: string): string;
  open(sealed: string): string | null;
}

/** Keeps a sent or failed message this long (for the status line), then forgets it. */
const KEEP_MS = 24 * 60 * 60 * 1000;
/** The instance's own entries in the memory table. */
export const INSTANCE = '';

export class Store {
  constructor(
    private readonly database: PluginDatabase,
    private readonly secrets: Secrets,
  ) {}

  private get db() {
    return this.database.db<Tables>();
  }

  transaction<T>(work: () => Promise<T>): Promise<T> {
    return this.database.transaction(work);
  }

  async config(mapId: string): Promise<MapConfig | null> {
    const row = await this.db
      .selectFrom('discord_notify_config')
      .selectAll()
      .where('map_id', '=', mapId)
      .executeTakeFirst();
    return row ? this.toConfig(row) : null;
  }

  /** Maps switched on with somewhere to send to. */
  async activeConfigs(): Promise<MapConfig[]> {
    const rows = await this.db
      .selectFrom('discord_notify_config')
      .selectAll()
      .where('target', 'is not', null)
      .execute();
    const configs = await Promise.all(rows.map((r) => this.toConfig(r)));
    return configs.filter((c) => c.settings.enabled && c.settings.destinations.length > 0);
  }

  /**
   * Saves settings kept from before notifications in the new shape (the connected channel and
   * the channels some kinds had become notifications); `enabled` stays as it was. How many maps.
   */
  async migrateLegacy(
    now: number,
    /** A channel's label from Discord, for a channel whose label was not remembered. */
    channelLabel: (guildId: string, channelId: string) => Promise<string | null> = async () => null,
  ): Promise<number> {
    const rows = await this.db.selectFrom('discord_notify_config').selectAll().execute();
    let migrated = 0;
    for (const row of rows) {
      const config = await this.toConfig(row);
      if (!config.legacy) continue;
      for (const d of config.settings.destinations) {
        if (d.label !== UNKNOWN_CHANNEL || d.target.kind !== 'channel') continue;
        d.label = (await channelLabel(d.target.guildId, d.target.channelId).catch(() => null)) ?? d.label;
      }
      await this.saveConfig(config, now);
      migrated++;
    }
    return migrated;
  }

  async saveConfig(config: Pick<MapConfig, 'mapId' | 'settings'>, now: number): Promise<void> {
    // The first notification also fills the columns from before, for what still reads them.
    const first: Destination | undefined = config.settings.destinations[0];
    const target = first ? this.sealTarget(first) : null;
    const row = {
      map_id: config.mapId,
      settings: JSON.stringify(config.settings),
      target,
      target_label: first?.label ?? null,
      updated_at: now,
      guild_id: first?.target.kind === 'channel' ? first.target.guildId : null,
      bound_by: first?.target.kind === 'channel' ? first.boundBy : null,
    };
    const { map_id: _, ...update } = row;
    await this.db
      .insertInto('discord_notify_config')
      .values(row)
      .onConflict((oc) => oc.column('map_id').doUpdateSet(update))
      .execute();
  }

  /** Forgets everything about a deleted map. */
  async forgetMap(mapId: string): Promise<void> {
    await this.db.deleteFrom('discord_notify_config').where('map_id', '=', mapId).execute();
    await this.db.deleteFrom('discord_notify_outbox').where('map_id', '=', mapId).execute();
    await this.db.deleteFrom('discord_notify_status').where('map_id', '=', mapId).execute();
    await this.db.deleteFrom('discord_notify_memory').where('map_id', '=', mapId).execute();
  }

  /** A notification's target as the column from before keeps it: sealed JSON. */
  private sealTarget(destination: Destination): string {
    const t = destination.target;
    return t.kind === 'webhook'
      ? t.sealed
      : this.secrets.seal(JSON.stringify({ kind: 'channel', guildId: t.guildId, channelId: t.channelId }));
  }

  /** Where a notification posts, opened; null for a webhook that cannot be opened. */
  open(destination: Destination): Target | null {
    const t = destination.target;
    if (t.kind === 'channel') return t;
    const opened = this.secrets.open(t.sealed);
    if (!opened) return null;
    const parsed = JSON.parse(opened) as Target;
    return parsed.kind === 'webhook' ? parsed : null;
  }

  /** Queues messages; one whose key is already queued for the map is left out. */
  async enqueue(rows: ReadonlyArray<Omit<OutboxRow, 'attempts' | 'nextAttemptAt'>>): Promise<void> {
    if (rows.length === 0) return;
    await this.db
      .insertInto('discord_notify_outbox')
      .values(
        rows.map((r) => ({
          dedup_key: r.dedupKey ?? null,
          id: r.id,
          map_id: r.mapId,
          kind: r.kind,
          mention: r.mention ? 1 : 0,
          mention_user: r.mentionUser,
          destination: r.destination,
          embed: JSON.stringify(r.embed),
          status: 'pending',
          attempts: 0,
          created_at: r.createdAt,
          next_attempt_at: r.createdAt,
        })),
      )
      .onConflict((oc) => oc.columns(['map_id', 'dedup_key']).doNothing())
      .execute();
  }

  /** Drops messages of the map not yet posted, by their keys (a ping its sender took back). */
  async cancel(mapId: string, dedupKeys: readonly string[]): Promise<void> {
    if (dedupKeys.length === 0) return;
    await this.db
      .deleteFrom('discord_notify_outbox')
      .where('map_id', '=', mapId)
      .where('dedup_key', 'in', [...dedupKeys])
      .where('status', '=', 'pending')
      .execute();
  }

  /** Pending messages of every map, oldest first. */
  async pending(now: number, limit = 200): Promise<OutboxRow[]> {
    const rows = await this.db
      .selectFrom('discord_notify_outbox')
      .selectAll()
      .where('status', '=', 'pending')
      .where('next_attempt_at', '<=', now)
      .orderBy('created_at')
      .orderBy('id')
      .limit(limit)
      .execute();
    return rows.map((r) => ({
      id: r.id,
      mapId: r.map_id,
      kind: r.kind as DiscordNotifyKind,
      mention: Number(r.mention) === 1,
      mentionUser: r.mention_user ?? null,
      destination: r.destination ?? null,
      embed: JSON.parse(r.embed) as Embed,
      dedupKey: r.dedup_key ?? null,
      attempts: Number(r.attempts),
      createdAt: Number(r.created_at),
      nextAttemptAt: Number(r.next_attempt_at),
    }));
  }

  async pendingCount(mapId: string): Promise<number> {
    const row = await this.db
      .selectFrom('discord_notify_outbox')
      .select((eb) => eb.fn.countAll<number | string>().as('n'))
      .where('map_id', '=', mapId)
      .where('status', '=', 'pending')
      .executeTakeFirstOrThrow();
    return Number(row.n);
  }

  async markSent(ids: readonly string[], mapId: string, now: number): Promise<void> {
    if (ids.length > 0) {
      await this.db
        .updateTable('discord_notify_outbox')
        .set({ status: 'sent', next_attempt_at: now })
        .where('id', 'in', [...ids])
        .execute();
    }
    await this.saveStatus(mapId, { last_sent_at: now });
  }

  /** A failed attempt: retried at `retryAt`, or given up on (null). */
  async markFailed(
    rows: readonly OutboxRow[],
    mapId: string,
    error: string,
    now: number,
    retryAt: (row: OutboxRow) => number | null,
  ): Promise<void> {
    for (const row of rows) {
      const next = retryAt(row);
      await this.db
        .updateTable('discord_notify_outbox')
        .set({
          status: next === null ? 'failed' : 'pending',
          attempts: row.attempts + 1,
          next_attempt_at: next ?? now,
        })
        .where('id', '=', row.id)
        .execute();
    }
    await this.saveStatus(mapId, { last_error: error.slice(0, 500), last_error_at: now });
  }

  /** Puts messages back for later without counting an attempt (rate limits). */
  async postpone(ids: readonly string[], until: number): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .updateTable('discord_notify_outbox')
      .set({ next_attempt_at: until })
      .where('id', 'in', [...ids])
      .execute();
  }

  /** Drops messages that can no longer be sent (switched off; to one notification: removed, held up). */
  async drop(mapId: string, destination?: string): Promise<void> {
    let query = this.db
      .updateTable('discord_notify_outbox')
      .set({ status: 'failed' })
      .where('map_id', '=', mapId)
      .where('status', '=', 'pending');
    if (destination !== undefined) query = query.where('destination', '=', destination);
    await query.execute();
  }

  /** Gives these messages up (their notification is gone). */
  async discard(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .updateTable('discord_notify_outbox')
      .set({ status: 'failed' })
      .where('id', 'in', [...ids])
      .execute();
  }

  /** Drops the map's messages queued for notifications it no longer has. */
  async dropOthers(mapId: string, keep: readonly string[]): Promise<void> {
    let query = this.db
      .updateTable('discord_notify_outbox')
      .set({ status: 'failed' })
      .where('map_id', '=', mapId)
      .where('status', '=', 'pending');
    if (keep.length > 0)
      query = query.where((eb) =>
        eb.or([eb('destination', 'is', null), eb('destination', 'not in', [...keep])]),
      );
    await query.execute();
  }

  async prune(now: number): Promise<void> {
    await this.db
      .deleteFrom('discord_notify_outbox')
      .where('status', '!=', 'pending')
      .where('next_attempt_at', '<', now - KEEP_MS)
      .execute();
  }

  async status(mapId: string): Promise<Tables['discord_notify_status'] | null> {
    const row = await this.db
      .selectFrom('discord_notify_status')
      .selectAll()
      .where('map_id', '=', mapId)
      .executeTakeFirst();
    return row ?? null;
  }

  async saveStatus(
    mapId: string,
    patch: Partial<Omit<Tables['discord_notify_status'], 'map_id'>>,
  ): Promise<void> {
    const current = (await this.status(mapId)) ?? {
      map_id: mapId,
      last_sent_at: null,
      last_error: null,
      last_error_at: null,
      blocked: null,
      verified_at: null,
    };
    const row = { ...current, ...patch };
    const { map_id: _, ...update } = row;
    await this.db
      .insertInto('discord_notify_status')
      .values(row)
      .onConflict((oc) => oc.column('map_id').doUpdateSet(update))
      .execute();
  }

  async remember<T>(mapId: string, key: string): Promise<T | null> {
    const row = await this.db
      .selectFrom('discord_notify_memory')
      .select('value')
      .where('map_id', '=', mapId)
      .where('key', '=', key)
      .executeTakeFirst();
    return row ? (JSON.parse(row.value) as T) : null;
  }

  async memorize(mapId: string, key: string, value: unknown): Promise<void> {
    await this.db
      .insertInto('discord_notify_memory')
      .values({ map_id: mapId, key, value: JSON.stringify(value) })
      .onConflict((oc) => oc.columns(['map_id', 'key']).doUpdateSet({ value: JSON.stringify(value) }))
      .execute();
  }

  async forget(mapId: string, key: string): Promise<void> {
    await this.db
      .deleteFrom('discord_notify_memory')
      .where('map_id', '=', mapId)
      .where('key', '=', key)
      .execute();
  }

  /** The one server a map was connected to, from its row or the server names it remembers. */
  private async guildOf(row: Tables['discord_notify_config']): Promise<string | null> {
    if (row.guild_id) return row.guild_id;
    const names = await this.db
      .selectFrom('discord_notify_memory')
      .select('key')
      .where('map_id', '=', row.map_id)
      .where('key', 'like', 'guild-name:%')
      .execute();
    return names.length === 1 ? names[0]!.key.slice('guild-name:'.length) : null;
  }

  private async toConfig(row: Tables['discord_notify_config']): Promise<MapConfig> {
    const stored = JSON.parse(row.settings) as Partial<StoredSettings> & LegacySettings;
    if (Array.isArray(stored.destinations))
      return { mapId: row.map_id, settings: readSettings(stored, null, () => null) };
    // Settings from before notifications: the one channel (and the channels kinds had) become them.
    let legacy: LegacyTarget | null = null;
    const opened = row.target ? this.secrets.open(row.target) : null;
    if (row.target && opened) {
      const target = JSON.parse(opened) as Target;
      legacy = {
        target: target.kind === 'webhook' ? { kind: 'webhook', sealed: row.target } : target,
        label: row.target_label,
        boundBy: row.bound_by ?? null,
      };
    } else if (Object.values(stored.channels ?? {}).some(Boolean)) {
      // Disconnected, yet kinds kept channels of their own: on the server they were picked on.
      legacy = { target: null, label: null, boundBy: row.bound_by ?? null, guildId: await this.guildOf(row) };
    }
    const labels = new Map<string, string>();
    for (const channelId of Object.values(stored.channels ?? {})) {
      if (!channelId) continue;
      const label = await this.remember<string>(row.map_id, `channel-label:${channelId}`);
      if (label) labels.set(channelId, label);
    }
    return {
      mapId: row.map_id,
      settings: readSettings(stored, legacy, (id) => labels.get(id) ?? null),
      legacy: true,
    };
  }
}
