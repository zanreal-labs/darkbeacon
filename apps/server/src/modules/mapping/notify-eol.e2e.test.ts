import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { ConnectionDto, MapDto, NotificationsDto } from '@darkbeacon/shared';
import { SYSTEMS } from '../../adapters/mapping/testing.js';
import { startTestApp, type TestApp } from '../../test-support/test-app.js';

describeEachDialect('notify when EOL, personal', (t) => {
  let s: TestApp;
  let base: string;
  let connection: ConnectionDto;

  beforeEach(async () => {
    s = await startTestApp(t.db);
    const map = (await s.call('POST', '/api/maps', 'alice', { name: 'Home' })).body as MapDto;
    base = `/api/maps/${map.id}`;
    for (const [subjectId, role] of [
      ['vic', 'viewer'],
      ['bob', 'member'],
      ['mia', 'manager'],
    ])
      await s.call('POST', `${base}/access-rules`, 'alice', { subjectKind: 'account', subjectId, role });
    for (const solarSystemId of [SYSTEMS.c2, SYSTEMS.c5])
      await s.call('POST', `${base}/systems`, 'alice', { solarSystemId });
    connection = (
      await s.call('POST', `${base}/connections`, 'alice', { source: SYSTEMS.c2, target: SYSTEMS.c5 })
    ).body as ConnectionDto;
  });
  afterEach(async () => {
    await s.close();
  });

  const patch = (user: string, body: unknown) =>
    s.call('PATCH', `${base}/connections/${connection.id}`, user, body);
  // Read back as stored.
  const stored = async () =>
    (await s.call('GET', `${base}/connections/between/${SYSTEMS.c2}/${SYSTEMS.c5}`, 'alice'))
      .body as ConnectionDto;
  /** What reached someone's bell about end of life. */
  const eolBell = async (user: string) =>
    ((await s.call('GET', '/api/notifications', user)).body as NotificationsDto).notifications.filter(
      (n) => n.kind === 'eol',
    );

  it('is each pilot’s own: setting it names who set it, and each takes only themselves off', async () => {
    // A new connection (and every one from before) notifies nobody: the field is left out.
    expect(connection.notifyEolBy).toBeUndefined();

    expect((await patch('bob', { notifyEol: true })).body).toMatchObject({ notifyEolBy: ['bob'] });
    // Again changes nothing; a second pilot joins.
    await patch('bob', { notifyEol: true });
    await patch('mia', { notifyEol: true });
    expect((await stored()).notifyEolBy).toEqual(['bob', 'mia']);
    // Bob turns his off; Mia's stays.
    await patch('bob', { notifyEol: false });
    expect((await stored()).notifyEolBy).toEqual(['mia']);
    await patch('mia', { notifyEol: false });
    expect((await stored()).notifyEolBy).toBeUndefined();
  });

  it('takes the permission of editing the connection', async () => {
    expect((await patch('vic', { notifyEol: true })).status).toBe(403);
    expect((await patch('eve', { notifyEol: true })).status).toBe(404);
    expect((await stored()).notifyEolBy).toBeUndefined();
    // A locked connection is changed by managers only, this included.
    await patch('mia', { locked: true });
    expect((await patch('bob', { notifyEol: true })).status).toBe(403);
    expect((await patch('mia', { notifyEol: true })).body).toMatchObject({ notifyEolBy: ['mia'] });
    expect((await patch('bob', { notifyEol: 'yes' })).status).toBe(400);
  });

  it('tells each pilot who set it once per change, in their own bell, and nobody else', async () => {
    await patch('bob', { notifyEol: true });
    await patch('mia', { notifyEol: true });
    // Alice marks it end of life: Bob and Mia each get it once, Alice and Vic nothing.
    await patch('alice', { timeStatus: 'eol' });
    await vi.waitFor(async () => expect(await eolBell('bob')).toHaveLength(1));
    expect(await eolBell('mia')).toHaveLength(1);
    expect(await eolBell('alice')).toHaveLength(0);
    expect(await eolBell('vic')).toHaveLength(0);
    expect((await eolBell('bob'))[0]).toMatchObject({
      title: 'End of life: J100101 ↔ J100104',
      body: 'Less than 4 hours left.',
    });
    // The same state again, and a change that is not EOL: nothing more.
    await patch('alice', { timeStatus: 'eol' });
    await patch('alice', { note: 'rolling soon' });
    // Critical mass is the other change it tells.
    await patch('alice', { massStatus: 'critical' });
    await vi.waitFor(async () => expect(await eolBell('bob')).toHaveLength(2));
    expect((await eolBell('bob')).map((n) => n.title)).toContain('Critical mass: J100101 ↔ J100104');
    expect(await eolBell('mia')).toHaveLength(2);
    expect(await eolBell('alice')).toHaveLength(0);
  });

  it('tells nobody for a connection nobody set it on', async () => {
    await patch('alice', { timeStatus: 'eol', massStatus: 'critical' });
    for (const user of ['alice', 'bob', 'mia', 'vic']) expect(await eolBell(user)).toHaveLength(0);
  });
});
