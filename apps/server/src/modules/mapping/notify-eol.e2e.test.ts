import { afterEach, beforeEach, expect, it } from 'vitest';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { ConnectionDto, MapDto } from '@darkbeacon/shared';
import { SYSTEMS } from '../../adapters/mapping/testing.js';
import { startTestApp, type TestApp } from '../../test-support/test-app.js';

describeEachDialect('notify when EOL, per connection', (t) => {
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

  it('starts off, and any editor of the map turns it on and off', async () => {
    // A new connection (and every one from before) is not flagged: the field is left out.
    expect(connection.notifyEol).toBeUndefined();

    const on = await patch('bob', { notifyEol: true });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ notifyEol: true });
    expect((await stored()).notifyEol).toBe(true);

    const off = await patch('bob', { notifyEol: false });
    expect(off.status).toBe(200);
    expect((off.body as ConnectionDto).notifyEol).toBeUndefined();
    expect((await stored()).notifyEol).toBeUndefined();
  });

  it('takes the permission of editing the connection', async () => {
    // Viewers may not edit connections, so neither may they set this.
    expect((await patch('vic', { notifyEol: true })).status).toBe(403);
    // Nobody outside the map sees it at all.
    expect((await patch('eve', { notifyEol: true })).status).toBe(404);
    expect((await stored()).notifyEol).toBeUndefined();

    // A locked connection is changed by managers only, this flag included.
    await patch('mia', { locked: true });
    expect((await patch('bob', { notifyEol: true })).status).toBe(403);
    expect((await patch('mia', { notifyEol: true })).body).toMatchObject({ notifyEol: true });
  });

  it('rejects anything but true or false', async () => {
    expect((await patch('bob', { notifyEol: 'yes' })).status).toBe(400);
  });
});
