import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import type { Migration, MigrationProvider } from 'kysely/migration';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from './database.js';
import { migrateToLatest, ModuleMigrationProvider } from './migrator.js';
import { testDialects } from './testing.js';

/** Migrations that sort before others a database already has (a branch merged after them). */
const LATE = ['notifications/0005_personal_notifications', 'routing/0012_route_alert_from'];

/** Every migration this code ships except `left`. */
function without(left: readonly string[]): MigrationProvider {
  const all = new ModuleMigrationProvider();
  return {
    async getMigrations(): Promise<Record<string, Migration>> {
      return Object.fromEntries(
        Object.entries(await all.getMigrations()).filter(([name]) => !left.includes(name)),
      );
    },
  };
}

for (const dialect of testDialects()) {
  describe(`migrations numbered below ones already applied [${dialect}]`, () => {
    let db: Database | undefined;
    let cleanup = () => {};
    afterEach(async () => {
      await db?.close();
      cleanup();
      db = undefined;
    });

    async function open(): Promise<Database> {
      if (dialect === 'sqlite') {
        const dir = mkdtempSync(join(tmpdir(), 'dbk-late-'));
        cleanup = () => rmSync(dir, { recursive: true, force: true });
        return createDatabase({ filename: join(dir, 'app.db') });
      }
      const schema = `t_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
      return createDatabase({ url: process.env.TEST_DATABASE_URL!, schema, poolSize: 2 });
    }

    it('apply on a database that already has the later ones, and only they do', async () => {
      db = await open();
      // A database as production has it: notifications 0006 and 0007 and routing 0011 applied.
      const before = await migrateToLatest(db.kysely, { provider: without(LATE), schema: db.schema });
      expect(before).toEqual(
        expect.arrayContaining(['notifications/0006_alert_presets_seeded', 'notifications/0007_ping_fields']),
      );
      expect(before).not.toEqual(expect.arrayContaining([LATE[0]]));

      expect(await db.migrationStatus()).toMatchObject({ pending: LATE });
      expect(await db.migrate()).toEqual(LATE);
      expect((await db.migrationStatus()).pending).toEqual([]);

      // The columns are there: a notification for one account with its data, an alert from the chain.
      const k = db.kysely;
      await sql`insert into notification (id, map_id, kind, severity, title, body, url, author, account_id, data, created_at)
        values ('n1', 'm1', 'route', 'info', 'Route', '', null, null, 'a1', '{"jumps":3}', 1)`.execute(k);
      const rows = await sql<{
        account_id: string;
        data: string;
      }>`select account_id, data from notification`.execute(k);
      expect(rows.rows).toEqual([{ account_id: 'a1', data: '{"jumps":3}' }]);
      await sql`select count_from from routing_route_watches`.execute(k);
    });
  });
}
