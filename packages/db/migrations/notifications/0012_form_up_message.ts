import type { Kysely } from 'kysely';

/**
 * The default "Form up in {system}" preset said "x up in fleet chat", which those not in the fleet
 * yet cannot see. Presets still holding that exact message, as seeded and never changed, now say
 * "X up on comms"; any other text, a user's own, stays. Data only: the code before it reads the
 * same table during a blue/green switch.
 */
const BEFORE = 'Fleet is forming, x up in fleet chat.';
const AFTER = 'Fleet is forming. X up on comms.';

interface Tables {
  notification_alert_preset: { message: string };
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await (db as unknown as Kysely<Tables>)
    .updateTable('notification_alert_preset')
    .set({ message: AFTER })
    .where('message', '=', BEFORE)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await (db as unknown as Kysely<Tables>)
    .updateTable('notification_alert_preset')
    .set({ message: BEFORE })
    .where('message', '=', AFTER)
    .execute();
}
