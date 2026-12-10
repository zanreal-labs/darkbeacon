import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { config as zodConfig } from 'zod';
import nextConfig from '../../next.config';
import { OFFLINE_SCRIPT, PRECACHE } from '../pwa/sw-script';

describe('what the pages need for their Content-Security-Policy', () => {
  it('keeps React and Next.js from writing inline scripts into the pages', () => {
    // Without it the static shells carry inline scripts no nonce can reach, and the policy
    // (apps/server/src/web/web-proxy.ts) would block hydration.
    expect(nextConfig.experimental?.externalBrowserRuntime).toBe(true);
  });

  it("turns off zod's eval probe in the browser", async () => {
    await import('../instrumentation-client');
    expect(zodConfig().jitless).toBe(true);
  });

  it('keeps the offline page working: its script is a precached file, not inline', () => {
    const html = readFileSync(new URL('../../public/offline.html', import.meta.url), 'utf8');
    const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts.map((m) => [m[1]!.trim(), m[2]!.trim()])).toEqual([[`src="${OFFLINE_SCRIPT}"`, '']]);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    expect(PRECACHE).toContain(OFFLINE_SCRIPT);
  });
});
