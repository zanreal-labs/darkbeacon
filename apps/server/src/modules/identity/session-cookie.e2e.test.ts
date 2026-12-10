import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { MeDto } from '@darkbeacon/shared';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/config.js';
import { readSessionCookie, sessionCookieUpgrade } from './cookies.js';

/** name -> the whole Set-Cookie line, for the session's names. */
const setCookies = (response: Response) =>
  Object.fromEntries(response.headers.getSetCookie().map((c) => [c.split('=')[0]!, c]));

describeEachDialect('the session cookie', (t) => {
  let app: NestFastifyApplication;
  let base: string;

  const start = async (publicUrl: string) => {
    const config = {
      ...parseEnv({ NODE_ENV: 'test', PUBLIC_URL: publicUrl, DEMO_MODE: 'true' }),
      secretKey: 'x'.repeat(32),
    };
    app = await createApp(config, { database: t.db, logger: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  };
  const demo = async () => {
    const response = await fetch(`${base}/api/auth/demo`, { method: 'POST' });
    expect(response.status).toBe(200);
    return setCookies(response);
  };
  const me = (cookie: string) => fetch(`${base}/api/accounts/me`, { headers: { cookie } });

  afterEach(async () => {
    await app.close();
  });

  describe('over HTTPS', () => {
    beforeEach(() => start('https://map.example.com'));

    it('is __Host-dbk_session: Secure, Path=/, no Domain, and clears the name from before', async () => {
      const cookies = await demo();
      const host = cookies['__Host-dbk_session']!;
      expect(host).toMatch(
        /^__Host-dbk_session=[^;]+; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure$/,
      );
      expect(host).not.toMatch(/Domain=/i);
      expect(cookies.dbk_session).toMatch(/^dbk_session=; Path=\/; Max-Age=0;.*Secure$/);
      const token = host.split(';')[0]!.split('=')[1]!;
      const signedIn = await me(`__Host-dbk_session=${token}`);
      expect(signedIn.status).toBe(200);
      // Nothing to move once the browser has it.
      expect(setCookies(signedIn)['__Host-dbk_session']).toBeUndefined();
    });

    it('moves a session from before to __Host- on its next answer, without signing anyone out', async () => {
      const token = (await demo())['__Host-dbk_session']!.split(';')[0]!.split('=')[1]!;
      for (const name of ['dbk_session', 'ww_session']) {
        const old = await me(`${name}=${token}`);
        expect(old.status, name).toBe(200);
        expect(((await old.json()) as MeDto).account.name, name).toBeTruthy();
        const moved = setCookies(old);
        expect(moved['__Host-dbk_session'], name).toBe(
          `__Host-dbk_session=${token}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure`,
        );
        expect(moved[name], name).toMatch(new RegExp(`^${name}=; Path=/; Max-Age=0;`));
      }
    });

    it('prefers __Host- and never takes a tossed cookie of the old name', async () => {
      const alice = (await demo())['__Host-dbk_session']!.split(';')[0]!.split('=')[1]!;
      const tossed = (await demo())['__Host-dbk_session']!.split(';')[0]!.split('=')[1]!;
      expect(alice).not.toBe(tossed);
      // A sibling subdomain set dbk_session (Domain=.example.com, Path=/api): the browser sends it first.
      const both = { headers: { cookie: `dbk_session=${tossed}; __Host-dbk_session=${alice}` } };
      expect(readSessionCookie(both)).toBe(alice);
      expect(sessionCookieUpgrade(both, true)).toEqual([]);
      // Two different values under the old name: one is not ours, so neither counts.
      const ambiguous = { headers: { cookie: `dbk_session=${tossed}; dbk_session=${alice}` } };
      expect(readSessionCookie(ambiguous)).toBeNull();
      expect(sessionCookieUpgrade(ambiguous, true)).toEqual([]);
      expect((await me(`dbk_session=${tossed}; dbk_session=${alice}`)).status).toBe(401);
      // The same value twice is the same session.
      expect(readSessionCookie({ headers: { cookie: `dbk_session=${alice}; dbk_session=${alice}` } })).toBe(
        alice,
      );
    });

    it('signs out under every name', async () => {
      const token = (await demo())['__Host-dbk_session']!.split(';')[0]!.split('=')[1]!;
      const out = await fetch(`${base}/api/auth/logout`, {
        method: 'POST',
        headers: { cookie: `__Host-dbk_session=${token}` },
      });
      expect(out.status).toBe(204);
      const cleared = setCookies(out);
      for (const name of ['__Host-dbk_session', 'dbk_session', 'ww_session'])
        expect(cleared[name], name).toMatch(/Max-Age=0;.*Secure$/);
      expect((await me(`__Host-dbk_session=${token}`)).status).toBe(401);
    });
  });

  describe('over plain HTTP (local development)', () => {
    beforeEach(() => start('http://localhost:3000'));

    it('stays dbk_session: __Host- needs Secure', async () => {
      const cookies = await demo();
      expect(cookies['__Host-dbk_session']).toBeUndefined();
      expect(cookies.dbk_session).toMatch(
        /^dbk_session=[^;]+; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax$/,
      );
      const token = cookies.dbk_session!.split(';')[0]!.split('=')[1]!;
      const signedIn = await me(`dbk_session=${token}`);
      expect(signedIn.status).toBe(200);
      expect(signedIn.headers.getSetCookie()).toEqual([]);
    });
  });
});
