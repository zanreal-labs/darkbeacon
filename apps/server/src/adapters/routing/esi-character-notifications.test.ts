import { describe, expect, it } from 'vitest';
import { describeEachDialect } from '@darkbeacon/db/testing';
import { CHARACTER_NOTIFICATIONS_SCOPE } from '@darkbeacon/routing';
import { EsiCharacterNotificationReader, KyselyToldAttacks } from './esi-character-notifications.js';

describe('EsiCharacterNotificationReader', () => {
  it('reads the notifications with the login, and asks nothing without the scope', async () => {
    const asked: Array<{ url: string; auth: string | null }> = [];
    const reader = (scopes: string[]) =>
      new EsiCharacterNotificationReader({
        userAgent: 'test',
        scopes: async () => scopes,
        accessToken: async () => 'token',
        baseUrl: 'https://esi.test',
        fetch: (async (url: string, init: RequestInit) => {
          asked.push({ url, auth: (init.headers as Record<string, string>).authorization ?? null });
          return Response.json([
            {
              notification_id: 7,
              type: 'StructureUnderAttack',
              timestamp: '2026-12-19T21:55:00Z',
              text: 'a: 1',
            },
            { notification_id: 8, type: 'Broken', timestamp: 'not a time' },
          ]);
        }) as typeof fetch,
      });
    expect(await reader([]).notifications(5)).toEqual([]);
    expect(asked).toEqual([]);
    expect(await reader([CHARACTER_NOTIFICATIONS_SCOPE]).notifications(5)).toEqual([
      {
        notificationId: 7,
        type: 'StructureUnderAttack',
        timestamp: Date.parse('2026-12-19T21:55:00Z'),
        text: 'a: 1',
      },
    ]);
    expect(asked).toEqual([{ url: 'https://esi.test/characters/5/notifications', auth: 'Bearer token' }]);
  });
});

describeEachDialect('KyselyToldAttacks', (t) => {
  it('remembers what was told once, and prunes the old', async () => {
    const told = new KyselyToldAttacks(t.db);
    await told.add('StructureUnderAttack:1:100', 1_000);
    await told.add('StructureUnderAttack:1:100', 2_000);
    await told.add('StructureLostShields:1:200', 5_000);
    expect(await told.has('StructureUnderAttack:1:100')).toBe(true);
    await told.prune(3_000);
    expect(await told.has('StructureUnderAttack:1:100')).toBe(false);
    expect(await told.has('StructureLostShields:1:200')).toBe(true);
  });
});
