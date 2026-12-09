import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { loadConfig, parseEnv } from './config.js';

describe('config', () => {
  it('applies defaults', () => {
    const config = parseEnv({});
    expect(config).toMatchObject({
      env: 'development',
      publicUrl: 'http://localhost:3000',
      port: 3000,
      dataDir: '/data',
      esiBaseUrl: 'https://esi.evetech.net',
      cluster: 'none',
      demoMode: false,
      deprecated: [],
      discord: null,
      eve: null,
      databaseUrl: undefined,
    });
  });

  it('points ESI elsewhere only when asked (load tests)', () => {
    expect(parseEnv({ ESI_BASE_URL: 'http://fake-esi:8080/' }).esiBaseUrl).toBe('http://fake-esi:8080');
    expect(() => parseEnv({ ESI_BASE_URL: 'not a url' })).toThrow(/ESI_BASE_URL/);
  });

  it('clusters only on Postgres', () => {
    expect(parseEnv({ CLUSTER: 'postgres', DATABASE_URL: 'postgres://x/y' }).cluster).toBe('postgres');
    expect(() => parseEnv({ CLUSTER: 'postgres' })).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({ CLUSTER: 'redis' })).toThrow(/CLUSTER/);
  });

  it('reads oauth clients and treats empty values as unset', () => {
    const config = parseEnv({ DISCORD_CLIENT_ID: 'a', DISCORD_CLIENT_SECRET: 'b', EVE_CLIENT_ID: '' });
    expect(config.discord).toEqual({ clientId: 'a', clientSecret: 'b' });
    expect(config.eve).toBeNull();
  });

  it('rejects half-configured clients, bad urls and demo mode in production', () => {
    expect(() => parseEnv({ DISCORD_CLIENT_ID: 'a' })).toThrow(/DISCORD_CLIENT_SECRET/);
    expect(() => parseEnv({ DATABASE_URL: 'mysql://x' })).toThrow(/postgres/);
    expect(() => parseEnv({ NODE_ENV: 'production', DEMO_MODE: 'true' })).toThrow(/ALLOW_DEMO_MODE/);
    expect(() => parseEnv({ NODE_ENV: 'production', DEV_LOGIN: 'true' })).toThrow(/ALLOW_DEMO_MODE/);
    expect(parseEnv({ NODE_ENV: 'production', DEMO_MODE: 'true', ALLOW_DEMO_MODE: 'true' }).demoMode).toBe(
      true,
    );
  });

  it('turns APNs on only with all three APNS_* variables, and never refuses to start over them', () => {
    expect(parseEnv({})).toMatchObject({ apns: null, apnsMissing: [] });
    const on = parseEnv({
      APNS_KEY_ID: 'K',
      APNS_TEAM_ID: 'T',
      APNS_KEY_PATH: '/run/secrets/apns/AuthKey.p8',
    });
    expect(on.apns).toEqual({
      keyId: 'K',
      teamId: 'T',
      keyPath: '/run/secrets/apns/AuthKey.p8',
      topic: 'space.darkbeacon.app.dev',
    });
    expect(
      parseEnv({ APNS_KEY_ID: 'K', APNS_TEAM_ID: 'T', APNS_KEY_PATH: '/k', APNS_TOPIC: 'x.y' }).apns?.topic,
    ).toBe('x.y');
    const half = parseEnv({ NODE_ENV: 'production', APNS_KEY_ID: 'K', APNS_TEAM_ID: '' });
    expect(half).toMatchObject({ apns: null, apnsMissing: ['APNS_TEAM_ID', 'APNS_KEY_PATH'] });
  });

  it('keeps DEV_LOGIN and ALLOW_DEV_LOGIN as deprecated aliases', () => {
    const config = parseEnv({ NODE_ENV: 'production', DEV_LOGIN: 'true', ALLOW_DEV_LOGIN: 'true' });
    expect(config.demoMode).toBe(true);
    expect(config.deprecated).toEqual(['DEV_LOGIN (use DEMO_MODE)', 'ALLOW_DEV_LOGIN (use ALLOW_DEMO_MODE)']);
    expect(parseEnv({ DEMO_MODE: 'true' })).toMatchObject({ demoMode: true, deprecated: [] });
  });

  it('generates and keeps a secret key in DATA_DIR', async () => {
    const dir = mkdtempSync(`${tmpdir()}/dbk-config-`);
    const first = await loadConfig({ DATA_DIR: dir });
    const second = await loadConfig({ DATA_DIR: dir });
    expect(first.secretKey.length).toBeGreaterThanOrEqual(32);
    expect(second.secretKey).toBe(first.secretKey);
    expect(readFileSync(`${dir}/secret.key`, 'utf8').trim()).toBe(first.secretKey);
  });
});
