import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { PushKeyDto } from '@darkbeacon/shared';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/config.js';
import { ActorResolverRegistry } from '../../platform/actor.js';

describeEachDialect('native app devices over HTTP', (t) => {
  let app: NestFastifyApplication;
  let base: string;

  const call = async (method: string, path: string, user: string | null, body?: unknown) => {
    const response = await fetch(`http://${base}${path}`, {
      method,
      headers: {
        ...(user ? { 'x-test-actor': user } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
  };

  beforeEach(async () => {
    // No APNS_* in the environment: APNs is off, devices may still sign up.
    const config = { ...parseEnv({ NODE_ENV: 'test' }), secretKey: 'x'.repeat(32) };
    app = await createApp(config, { database: t.db, logger: false });
    app.get(ActorResolverRegistry).use(async (req) => {
      const match = /^(\w+)$/.exec(String(req.headers['x-test-actor'] ?? ''));
      return match ? { kind: 'account', id: match[1]!, instanceRole: 'user' } : null;
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    base = `127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await app.close();
  });

  it('keeps a signed-in device token, refuses strangers and junk, and lets the device sign off', async () => {
    const device = { token: 'ab'.repeat(32), platform: 'ios', environment: 'sandbox' };
    const path = '/api/notifications/push/native';

    expect((await call('PUT', path, null, device)).status).toBe(401);
    expect((await call('PUT', path, 'alice', { ...device, token: 'not hex' })).status).toBe(400);
    expect((await call('PUT', path, 'alice', { ...device, environment: 'staging' })).status).toBe(400);
    expect((await call('PUT', path, 'alice', device)).status).toBe(204);
    // Again (every launch), and from another account on the same device.
    expect((await call('PUT', path, 'alice', device)).status).toBe(204);
    expect((await call('PUT', path, 'bob', device)).status).toBe(204);

    const key = (await call('GET', '/api/notifications/push/key', 'alice')).body as PushKeyDto;
    expect(key.native).toBe(false);

    expect((await call('POST', `${path}/unsubscribe`, 'bob', { token: device.token })).status).toBe(204);
    expect((await call('POST', `${path}/unsubscribe`, null, { token: device.token })).status).toBe(401);
  });
});
