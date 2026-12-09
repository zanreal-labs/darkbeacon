import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { up } from '../migrations/notifications/0012_form_up_message.js';
import { describeEachDialect } from './testing.js';

interface Tables {
  notification_alert_preset: {
    id: string;
    map_id: string;
    title: string;
    message: string;
    level: string;
    requires_system: number;
    created_at: number;
    updated_at: number;
  };
}

describeEachDialect('migration notifications/0012_form_up_message', (t) => {
  // Ids are uuids on Postgres: each row by a name, its id made up.
  const ids = new Map<string, string>();
  const insert = (name: string, message: string) =>
    t.db
      .db<Tables>()
      .insertInto('notification_alert_preset')
      .values({
        id: ids.set(name, randomUUID()).get(name)!,
        map_id: randomUUID(),
        title: 'Form up in {system}',
        message,
        level: 'peacetime',
        requires_system: 1,
        created_at: 1,
        updated_at: 1,
      })
      .execute();
  const messages = async () =>
    Object.fromEntries(
      (
        await t.db
          .db<Tables>()
          .selectFrom('notification_alert_preset')
          .select(['id', 'message', 'updated_at'])
          .execute()
      ).map((r) => [[...ids].find(([, id]) => id === r.id)![0], [r.message, Number(r.updated_at)]]),
    );

  it("fixes the untouched default's message and leaves every edited one as it is", async () => {
    await insert('seeded', 'Fleet is forming, x up in fleet chat.');
    await insert('edited', 'Fleet is forming, x up in fleet chat. Bring logi.');
    await insert('own', 'Form up on the titan.');

    await up(t.db.db());

    expect(await messages()).toEqual({
      seeded: ['Fleet is forming. X up on comms.', 1],
      edited: ['Fleet is forming, x up in fleet chat. Bring logi.', 1],
      own: ['Form up on the titan.', 1],
    });
  });
});
