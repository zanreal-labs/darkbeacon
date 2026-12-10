import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { safeNext } from './lib/safe-next';
import { proxy } from './proxy';

/** A browser opening a page (what the proxy signs demo visitors in for). */
const request = (
  path: string,
  cookie?: string,
  init: { method?: string; headers?: Record<string, string> } = {},
) =>
  new NextRequest(`http://darkbeacon.test${path}`, {
    method: init.method ?? 'GET',
    headers: { 'sec-fetch-dest': 'document', ...(cookie ? { cookie } : {}), ...init.headers },
  });

/** A navigation from a page of this site (the app's own redirect, a link on its pages). */
const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' };

function fakeApi(answer: () => Response) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => answer());
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('proxy', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lets visits with a session through without asking the API', async () => {
    const fetch = fakeApi(() => new Response(null, { status: 500 }));
    const response = await proxy(request('/m/home', 'dbk_session=abc'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect((await proxy(request('/account', 'ww_session=old'))).headers.get('x-middleware-next')).toBe('1');
    // A character's Access page is one of the app's pages.
    expect(
      (await proxy(request('/characters/access', 'dbk_session=abc'))).headers.get('x-middleware-next'),
    ).toBe('1');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends `/` straight to the map it should open, before any HTML', async () => {
    const fetch = fakeApi(() => Response.json({ slug: 'home-chain', reason: 'account' }));
    const response = await proxy(request('/', 'dbk_session=abc'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://darkbeacon.test/m/home-chain');
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/accounts\/me\/landing$/),
      expect.objectContaining({ headers: expect.objectContaining({ cookie: 'dbk_session=abc' }) }),
    );
    // No map to open (or the API did not answer): the page shows the first-map screen.
    fakeApi(() => Response.json({ slug: null, reason: null }));
    expect((await proxy(request('/', 'dbk_session=abc'))).headers.get('x-middleware-next')).toBe('1');
    fakeApi(() => new Response(null, { status: 500 }));
    expect((await proxy(request('/', 'dbk_session=abc'))).headers.get('x-middleware-next')).toBe('1');
  });

  it('sends the old settings page to the map with its settings dialog open', async () => {
    const fetch = fakeApi(() => new Response(null, { status: 500 }));
    const moved = async (path: string, cookie?: string) => {
      const response = await proxy(request(path, cookie));
      expect(response.status).toBe(307);
      return response.headers.get('location');
    };
    expect(await moved('/m/home-chain/settings', 'dbk_session=abc')).toBe(
      'http://darkbeacon.test/m/home-chain?settings=general',
    );
    // The old tab becomes the section; signed out it goes first to the map, then to sign-in.
    expect(await moved('/m/home-chain/settings/?tab=access')).toBe(
      'http://darkbeacon.test/m/home-chain?settings=access',
    );
    expect(await moved('/m/home-chain/settings?tab=notifications', 'dbk_session=abc')).toBe(
      'http://darkbeacon.test/m/home-chain?settings=discord',
    );
    expect(await moved('/m/home-chain/settings?tab=nope', 'dbk_session=abc')).toBe(
      'http://darkbeacon.test/m/home-chain?settings=general',
    );
    expect(fetch).not.toHaveBeenCalled();
    // Nothing else lives under a map.
    expect(
      (await proxy(request('/m/home-chain/history', 'dbk_session=abc'))).headers.get('x-middleware-next'),
    ).toBe('1');
  });

  it('signs a signed-out visit in as the demo account before the page renders', async () => {
    const fetch = fakeApi(
      () =>
        new Response('{}', {
          status: 200,
          headers: [
            ['set-cookie', 'dbk_session=demo; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax'],
            ['set-cookie', 'dbk_demo_out=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax'],
          ],
        }),
    );
    const response = await proxy(request('/m/demo-chain', 'dbk_theme=dark'));
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/auth\/demo$/),
      expect.objectContaining({ method: 'POST' }),
    );
    expect(response.headers.get('x-middleware-next')).toBe('1');
    // The browser keeps the session ...
    expect(response.headers.getSetCookie()).toEqual([
      'dbk_session=demo; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax',
      'dbk_demo_out=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
    ]);
    // ... and this very render already sees it.
    expect(response.headers.get('x-middleware-override-headers')).toContain('cookie');
    expect(response.headers.get('x-middleware-request-cookie')).toBe('dbk_theme=dark; dbk_session=demo');
  });

  it('sends signed-out visits to the sign-in page when there is no demo, or after signing out of it', async () => {
    fakeApi(() => new Response(null, { status: 404 }));
    const response = await proxy(request('/m/home?tab=labels'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://darkbeacon.test/login?next=%2Fm%2Fhome%3Ftab%3Dlabels',
    );
    expect((await proxy(request('/'))).headers.get('location')).toBe('http://darkbeacon.test/login');
    // A host named in forwarded headers is not trusted: the redirect stays on the request's own
    // address (Next.js turns it into a relative Location).
    const forwarded = new NextRequest('http://web.internal:3001/admin', {
      headers: {
        host: 'web.internal:3001',
        'x-forwarded-host': 'evil.example',
        'x-forwarded-proto': 'https',
      },
    });
    expect((await proxy(forwarded)).headers.get('location')).toBe(
      'http://web.internal:3001/login?next=%2Fadmin',
    );

    const fetch = fakeApi(() => new Response(null, { status: 500 }));
    const optedOut = await proxy(request('/', 'dbk_demo_out=1'));
    expect(optedOut.headers.get('location')).toBe('http://darkbeacon.test/login');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('knows the __Host- session cookie of HTTPS instances, and drops it with a Secure deletion', async () => {
    const fetch = fakeApi(
      () =>
        new Response('{}', {
          status: 200,
          headers: [
            [
              'set-cookie',
              '__Host-dbk_session=demo; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure',
            ],
            ['set-cookie', 'dbk_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure'],
          ],
        }),
    );
    const signedIn = await proxy(request('/m/home', '__Host-dbk_session=abc'));
    expect(signedIn.headers.get('x-middleware-next')).toBe('1');
    expect(fetch).not.toHaveBeenCalled();
    // A demo sign-in on an HTTPS instance: this very render sees the __Host- session.
    // (An earlier test left the proxy remembering a demo-less instance for a minute.)
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    const demo = await proxy(request('/m/demo-chain'));
    later.mockRestore();
    expect(demo.headers.get('x-middleware-request-cookie')).toBe('__Host-dbk_session=demo');
    const reset = await proxy(
      request('/login?reset=1&next=%2Fadmin', '__Host-dbk_session=stale', { headers: SAME_ORIGIN }),
    );
    const dropped = reset.headers.getSetCookie().find((c) => c.startsWith('__Host-dbk_session='))!;
    expect(dropped).toMatch(/Max-Age=0/);
    expect(dropped).toMatch(/Path=\//);
    expect(dropped).toMatch(/Secure/i);
  });

  it('shows the sign-in page only when signed out, and drops a stale session on request', async () => {
    const fetch = fakeApi(() => new Response(null, { status: 500 }));
    expect((await proxy(request('/login'))).headers.get('x-middleware-next')).toBe('1');
    expect((await proxy(request('/login?next=%2Fadmin', 'dbk_session=x'))).headers.get('location')).toBe(
      'http://darkbeacon.test/admin',
    );
    const reset = await proxy(
      request('/login?reset=1&next=%2Fadmin', 'dbk_session=stale', { headers: SAME_ORIGIN }),
    );
    expect(reset.headers.get('location')).toBe('http://darkbeacon.test/admin');
    expect(reset.headers.getSetCookie().join('\n')).toMatch(
      /dbk_session=;.*(Max-Age=0|Expires=Thu, 01 Jan 1970)/,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('drops the session cookie only when a page of this site asks, never from a link elsewhere', async () => {
    fakeApi(() => new Response(null, { status: 500 }));
    const reset = (headers: Record<string, string>) =>
      proxy(request('/login?reset=1&next=%2Fadmin', '__Host-dbk_session=s; dbk_session=s', { headers }));
    for (const headers of [
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'same-site' },
      { 'sec-fetch-site': 'none' },
      // Fetch metadata wins over a Referer that names this host.
      { 'sec-fetch-site': 'cross-site', referer: 'http://darkbeacon.test/m/home' },
      // Without fetch metadata, only a Referer of this host counts.
      {},
      { referer: 'https://evil.example/' },
      { referer: 'not a url' },
    ] as Array<Record<string, string>>) {
      const response = await reset(headers);
      expect(response.headers.getSetCookie(), JSON.stringify(headers)).toEqual([]);
      // The sign-in page, not a redirect back to `next`: a stale cookie cannot loop.
      expect(response.headers.get('location'), JSON.stringify(headers)).toBeNull();
      expect(response.headers.get('x-middleware-next'), JSON.stringify(headers)).toBe('1');
    }
    for (const headers of [SAME_ORIGIN, { referer: 'http://darkbeacon.test/m/home' }]) {
      const response = await reset(headers);
      expect(response.headers.get('location'), JSON.stringify(headers)).toBe('http://darkbeacon.test/admin');
      expect(response.headers.getSetCookie().join('\n'), JSON.stringify(headers)).toMatch(
        /__Host-dbk_session=;.*Max-Age=0/,
      );
    }
  });

  it('lets the support page take its own signed-out visits, and comes back to it after sign-in', async () => {
    const fetch = fakeApi(() => new Response(null, { status: 500 }));
    const page = await proxy(request('/support?kind=ticket&origin=https%3A%2F%2Fmap.example.com'));
    expect(page.headers.get('x-middleware-next')).toBe('1');
    expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    // No demo sign-in there: the page takes the opener's context first, then offers the sign-in.
    expect(fetch).not.toHaveBeenCalled();
    const next = '/support?kind=ticket&origin=https%3A%2F%2Fmap.example.com';
    const back = await proxy(request(`/login?next=${encodeURIComponent(next)}`, 'dbk_session=x'));
    expect(back.headers.get('location')).toBe(`http://darkbeacon.test${next}`);
    // The page's sign-in link drops a stale cookie first, then shows the sign-in page.
    const login = `/login?${new URLSearchParams({ next })}`;
    const reset = await proxy(
      request(`/login?${new URLSearchParams({ reset: '1', next: login })}`, 'dbk_session=stale', {
        headers: SAME_ORIGIN,
      }),
    );
    expect(reset.headers.get('location')).toBe(`http://darkbeacon.test${login}`);
    expect(reset.headers.getSetCookie().join('\n')).toMatch(/dbk_session=;/);
    expect((await proxy(request(login))).headers.get('x-middleware-next')).toBe('1');
  });

  it('only follows same-site paths after sign-in', () => {
    expect(safeNext('/m/x')).toBe('/m/x');
    expect(safeNext('/m/x?tab=labels#a')).toBe('/m/x?tab=labels#a');
    expect(safeNext('/a/../m/x')).toBe('/m/x');
    expect(safeNext('//evil.example')).toBe('/');
    expect(safeNext('https://evil.example')).toBe('/');
    expect(safeNext('/\\evil.example/phish')).toBe('/');
    expect(safeNext('/\t/evil.example')).toBe('/');
    expect(safeNext('/\n/evil.example')).toBe('/');
    expect(safeNext('/a/..//evil.example')).toBe('/');
    expect(safeNext('/%2F/evil.example')).toBe('/%2F/evil.example');
    expect(safeNext(null)).toBe('/');
  });

  it('never redirects off-site from the sign-in page', async () => {
    fakeApi(() => new Response(null, { status: 500 }));
    // Each of these resolved to http://evil.example/... before.
    for (const next of [
      '/%5Cevil.example/phish',
      '/%09/evil.example',
      '/%5C%09evil.example',
      '/a/..//evil.example',
    ]) {
      for (const cookie of [undefined, 'dbk_session=x']) {
        const response = await proxy(
          request(`/login?reset=1&next=${next}`, cookie, { headers: SAME_ORIGIN }),
        );
        expect(new URL(response.headers.get('location')!).host).toBe('darkbeacon.test');
        const signedIn = await proxy(request(`/login?next=${next}`, 'dbk_session=x'));
        expect(new URL(signedIn.headers.get('location')!).host).toBe('darkbeacon.test');
      }
    }
  });

  it('signs in only browsers opening a page, not crawlers, prefetches or unknown paths', async () => {
    // Past the minute an earlier "no demo here" answer is remembered for.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 5 * 60_000);
    const fetch = fakeApi(() => new Response(null, { status: 500 }));
    for (const path of [
      '/robots.txt',
      '/wp-login.php',
      '/apple-touch-icon.png',
      '/.well-known/security.txt',
      '/m',
    ]) {
      const response = await proxy(request(path));
      expect(response.headers.get('x-middleware-next'), path).toBe('1');
    }
    // Not a page visit: no session is created, the sign-in page is where to go.
    const head = await proxy(request('/', undefined, { method: 'HEAD' }));
    expect(head.headers.get('location')).toBe('http://darkbeacon.test/login');
    const bot = new NextRequest('http://darkbeacon.test/m/demo-chain', { headers: { 'user-agent': 'bot' } });
    expect((await proxy(bot)).headers.get('location')).toBe(
      'http://darkbeacon.test/login?next=%2Fm%2Fdemo-chain',
    );
    const prefetch = await proxy(
      request('/admin', undefined, { headers: { rsc: '1', 'next-router-prefetch': '1' } }),
    );
    expect(prefetch.status).toBe(307);
    expect(fetch).not.toHaveBeenCalled();

    const curl = { accept: 'text/html,*/*', 'user-agent': 'curl/8.5.0' };
    expect((await proxy(new NextRequest('http://darkbeacon.test/', { headers: curl }))).status).toBe(307);
    expect(fetch).not.toHaveBeenCalled();

    // A client-side navigation, a document load, and a browser on plain HTTP (no fetch metadata
    // there) do ask.
    const firefox = {
      accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      'user-agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
    };
    await proxy(new NextRequest('http://darkbeacon.test/', { headers: firefox }));
    await proxy(request('/m/demo-chain', undefined, { headers: { 'sec-fetch-dest': 'empty', rsc: '1' } }));
    await proxy(request('/account'));
    expect(fetch).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });

  it('lets public maps through for anyone, never signing in and never sending to sign-in', async () => {
    const fetch = fakeApi(() => new Response(null, { status: 500 }));
    for (const cookie of [undefined, 'dbk_session=abc']) {
      const response = await proxy(request('/p/Zq3vT8nKpL2xYw7c', cookie));
      expect(response.headers.get('x-middleware-next')).toBe('1');
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
      expect(response.headers.getSetCookie()).toEqual([]);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends a signed-out OAuth consent visit to sign-in with its whole query', async () => {
    fakeApi(() => new Response(null, { status: 404 }));
    const path = '/oauth/authorize?response_type=code&client_id=abc&state=xyz';
    const response = await proxy(request(path));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      `http://darkbeacon.test/login?${new URLSearchParams({ next: path })}`,
    );
  });
});
