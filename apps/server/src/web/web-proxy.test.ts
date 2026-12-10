import { createHash } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { describeEachDialect } from '@darkbeacon/db/testing';
import WebSocket, { WebSocketServer } from 'ws';
import { themeHeadScript } from '@darkbeacon/theme-sdk';
import { createApp, pagePolicy } from '../app.js';
import { parseEnv } from '../config/config.js';
import { contentSecurityPolicy, forwardUpgrade, THEME_SCRIPT_HASH } from './web-proxy.js';

/** A stand-in for the Next.js server: records what reached it and streams on request. */
function fakeWebServer() {
  const seen: { method: string; url: string; headers: IncomingHttpHeaders; body: string }[] = [];
  let release: () => void = () => {};
  const server: Server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      if (req.url === '/healthz') return res.end('ok');
      if (req.url === '/signs-in') {
        res.writeHead(200, { 'set-cookie': '__Host-dbk_session=new; Path=/; Secure' });
        return res.end('signed in');
      }
      if (req.url === '/csp') {
        res.writeHead(200, { 'content-security-policy': "img-src 'none'" });
        return res.end('own policy');
      }
      if (req.url === '/stream') {
        // The shell goes out first; the rest only once the test saw it arrive.
        res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'a=1; Path=/' });
        res.write('<main>shell</main>');
        release = () => res.end('<p>streamed</p>');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain', 'set-cookie': ['a=1; Path=/', 'b=2; Path=/'] });
      res.end(`page ${req.url}`);
    });
  });
  const upgrades: string[] = [];
  server.on('upgrade', (req: { url?: string }) => upgrades.push(req.url ?? ''));
  const sockets = new WebSocketServer({ server, path: '/_next/webpack-hmr' });
  sockets.on('connection', (socket) => socket.on('message', (data) => socket.send(`echo ${String(data)}`)));
  return {
    seen,
    upgrades,
    release: () => release(),
    listen: () =>
      new Promise<string>((resolve) =>
        server.listen(0, '127.0.0.1', () =>
          resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
        ),
      ),
    close: () =>
      new Promise<void>((resolve) => {
        sockets.close();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Sends a WebSocket upgrade by hand and reads until the server closes the socket (or 3 s pass). */
function rawUpgrade(
  base: string,
  method: string,
  path: string,
): Promise<{ answer: string; closed: boolean }> {
  const [host, port] = base.split(':');
  return new Promise((resolve) => {
    const socket = connect(Number(port), host);
    let answer = '';
    const timer = setTimeout(() => {
      resolve({ answer, closed: false });
      socket.destroy();
    }, 3_000);
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => (answer += chunk));
    socket.on('error', () => {});
    socket.on('close', () => {
      clearTimeout(timer);
      resolve({ answer, closed: true });
    });
    socket.write(
      `${method} ${path} HTTP/1.1\r\nhost: ${base}\r\nconnection: Upgrade\r\nupgrade: websocket\r\n` +
        'sec-websocket-version: 13\r\nsec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
    );
  });
}

describeEachDialect('web proxy', (t) => {
  let web: ReturnType<typeof fakeWebServer>;
  let app: NestFastifyApplication;
  let base: string;
  let origin: string;

  const start = async (origin: string, env: Record<string, string> = {}) => {
    const config = { ...parseEnv({ NODE_ENV: 'test', ...env }), secretKey: 'x'.repeat(32) };
    app = await createApp(config, { database: t.db, logger: false, web: { origin } });
    await app.listen({ port: 0, host: '127.0.0.1' });
    base = `127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  };

  beforeEach(async () => {
    web = fakeWebServer();
    origin = await web.listen();
    await start(origin);
  });

  afterEach(async () => {
    await app.close();
    await web.close();
  });

  it('keeps /api with Nest and sends every other path to the web server', async () => {
    // Healthy means the web server answers too (its state is for admins; anyone sees the status).
    const health = await fetch(`http://${base}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'ok' });
    const missing = await fetch(`http://${base}/api/nope`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: 'not_found' } });

    const page = await fetch(`http://${base}/m/home?tab=x`, { headers: { cookie: 'dbk_session=s' } });
    expect(await page.text()).toBe('page /m/home?tab=x');
    expect(page.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    const forwarded = web.seen.find((r) => r.url === '/m/home?tab=x')!;
    expect(forwarded.headers).toMatchObject({
      cookie: 'dbk_session=s',
      host: base,
      'x-forwarded-host': base,
      'x-forwarded-proto': 'http',
      'x-forwarded-for': '127.0.0.1',
    });
    expect(web.seen.some((r) => r.url.startsWith('/api'))).toBe(false);
  });

  it('does not pass on a host the client names in x-forwarded-host', async () => {
    await fetch(`http://${base}/admin`, {
      headers: { 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https' },
    });
    await fetch(`http://${base}/account`, { headers: { 'x-forwarded-proto': 'javascript' } });
    const admin = web.seen.find((r) => r.url === '/admin')!;
    // The scheme a TLS-terminating proxy reports is kept; the host is the one the request went to.
    expect(admin.headers).toMatchObject({
      host: base,
      'x-forwarded-host': base,
      'x-forwarded-proto': 'https',
    });
    expect(web.seen.find((r) => r.url === '/account')!.headers['x-forwarded-proto']).toBe('http');
  });

  it('forbids framing every page and sends HSTS over HTTPS', async () => {
    // A sibling subdomain is the same site: the cookie would go along into its frame.
    for (const path of ['/m/home', '/admin', '/login']) {
      const page = await fetch(`http://${base}${path}`);
      expect(page.headers.get('x-frame-options')).toBe('DENY');
      expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      // Plain HTTP: no HSTS (browsers ignore it there anyway).
      expect(page.headers.get('strict-transport-security')).toBeNull();
    }
    const secure = await fetch(`http://${base}/login`, { headers: { 'x-forwarded-proto': 'https' } });
    expect(secure.headers.get('strict-transport-security')).toBe('max-age=63072000');
    expect(secure.headers.get('x-frame-options')).toBe('DENY');

    // The starting page too.
    await web.close();
    const starting = await fetch(`http://${base}/`, { headers: { 'x-forwarded-proto': 'https' } });
    expect(starting.status).toBe(503);
    expect(starting.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(starting.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(starting.headers.get('strict-transport-security')).toBe('max-age=63072000');
  });

  it('limits page requests per client address, as the API does', async () => {
    await app.close();
    // A small budget, so the test does not race the refill.
    await start(origin, { RATE_LIMIT_PER_ADDRESS: '10' });
    const from = (ip: string) => ({ headers: { 'x-forwarded-for': ip, cookie: 'dbk_session=garbage' } });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++)
      statuses.push((await fetch(`http://${base}/maps`, from('198.51.100.64'))).status);
    expect(statuses).toEqual([...Array(10).fill(200), 429, 429]);
    const refused = await fetch(`http://${base}/healthz`, from('198.51.100.64'));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    const rendered = web.seen.filter((r) => r.url === '/maps' || r.url === '/healthz').length;
    expect(rendered).toBe(10);
    // Build assets are not counted; another address and the server's own loopback calls are not affected.
    expect((await fetch(`http://${base}/_next/static/chunks/a.js`, from('198.51.100.64'))).status).toBe(200);
    expect((await fetch(`http://${base}/maps`, from('198.51.100.65'))).status).toBe(200);
    expect((await fetch(`http://${base}/maps`)).status).toBe(200);
  });

  it('sends every page an enforcing Content-Security-Policy with a fresh nonce Next.js also gets', async () => {
    const nonces: string[] = [];
    for (const path of ['/m/home', '/account']) {
      const page = await fetch(`http://${base}${path}`, {
        // A policy the client sends is never what Next.js takes its nonce from.
        headers: { 'content-security-policy': "script-src 'nonce-chosen-by-client'" },
      });
      const policy = page.headers.get('content-security-policy')!;
      expect(page.headers.get('content-security-policy-report-only')).toBeNull();
      const directives = Object.fromEntries(
        policy.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1).join(' ')]),
      );
      const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(directives['script-src']!)![1]!;
      nonces.push(nonce);
      expect(directives['script-src']).toBe(`'self' 'nonce-${nonce}' ${THEME_SCRIPT_HASH}`);
      expect(directives['style-src']).toBe("'self' 'unsafe-inline'");
      expect(directives['img-src']).toBe(
        "'self' data: blob: https://images.evetech.net https://cdn.discordapp.com",
      );
      // The support hub (the maintainers' by default) is the one other origin pages fetch from.
      const hub = pagePolicy(parseEnv({ NODE_ENV: 'test' }), process.env).connect!;
      expect(directives['connect-src']).toBe(
        ["'self'", `ws://${base}`, ...hub, 'ipc:', 'http://ipc.localhost'].join(' '),
      );
      for (const [name, value] of [
        ['default-src', "'self'"],
        ['object-src', "'none'"],
        ['base-uri', "'self'"],
        ['form-action', "'self'"],
        ['frame-ancestors', "'none'"],
      ] as const)
        expect(directives[name], name).toBe(value);
      // The web server renders with the same policy, so its scripts carry the same nonce.
      const forwarded = web.seen.find((r) => r.url === path)!;
      expect(forwarded.headers['content-security-policy']).toBe(policy);
    }
    expect(nonces[0]).not.toBe(nonces[1]);
    expect(nonces.every((n) => Buffer.from(n, 'base64').length === 16)).toBe(true);
  });

  it("passes on the web server's own policy beside its own", async () => {
    const page = await fetch(`http://${base}/csp`);
    expect(page.headers.get('content-security-policy')).toMatch(/frame-ancestors 'none', img-src 'none'$/);
  });

  it('moves a session from before to __Host- on a page answer over HTTPS, unless the page sets one', async () => {
    await app.close();
    await start(origin, { PUBLIC_URL: 'https://map.example.com' });
    const page = await fetch(`http://${base}/m/home`, { headers: { cookie: 'dbk_session=tok' } });
    expect(page.headers.getSetCookie()).toEqual([
      'a=1; Path=/',
      'b=2; Path=/',
      '__Host-dbk_session=tok; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure',
      'dbk_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure',
    ]);
    // Already moved: nothing more.
    const moved = await fetch(`http://${base}/m/home`, { headers: { cookie: '__Host-dbk_session=tok' } });
    expect(moved.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    // The page signs in itself (a demo visit): its own session cookie wins.
    const demo = await fetch(`http://${base}/signs-in`, { headers: { cookie: 'dbk_session=old' } });
    expect(demo.headers.getSetCookie()).toEqual(['__Host-dbk_session=new; Path=/; Secure']);
  });

  it('passes request bodies through untouched', async () => {
    const body = JSON.stringify({ hello: 'world' });
    await fetch(`http://${base}/m/home`, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/json' },
    });
    expect(web.seen.find((r) => r.method === 'POST')).toMatchObject({ url: '/m/home', body });
  });

  it('streams the answer chunk by chunk', async () => {
    const response = await fetch(`http://${base}/stream`);
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    // The first chunk arrives while the web server still holds the rest back.
    expect((await reader.read()).value).toBe('<main>shell</main>');
    web.release();
    let rest = '';
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += chunk.value;
    expect(rest).toBe('<p>streamed</p>');
  });

  it('forwards other WebSocket upgrades and keeps /ws for the realtime gateway', async () => {
    const hmr = new WebSocket(`ws://${base}/_next/webpack-hmr`);
    await new Promise((resolve, reject) => hmr.once('open', resolve).once('error', reject));
    hmr.send('ping');
    expect(String(await new Promise((resolve) => hmr.once('message', resolve)))).toBe('echo ping');
    hmr.close();

    const realtime = new WebSocket(`ws://${base}/ws`);
    await new Promise((resolve, reject) => realtime.once('open', resolve).once('error', reject));
    realtime.send(JSON.stringify({ op: 'subscribe', stream: 'instance' }));
    const answer = JSON.parse(String(await new Promise((resolve) => realtime.once('message', resolve))));
    expect(answer).toMatchObject({ op: 'error', code: 'unauthenticated' });
    realtime.close();
  });

  it('refuses at once an upgrade on any other path, whatever its method', async () => {
    // Node hands every request carrying Upgrade to the upgrade listener, never to Fastify.
    for (const [method, path] of [
      ['GET', '/x'],
      ['GET', '/'],
      ['OPTIONS', '/api/health'],
      ['GET', '/api/health'],
      ['GET', '/mcp'],
    ] as const) {
      const { answer, closed } = await rawUpgrade(base, method, path);
      expect(answer, `${method} ${path}`).toMatch(/^HTTP\/1\.1 404 /);
      expect(closed, `${method} ${path}`).toBe(true);
    }
    expect(web.upgrades).toEqual([]);
  });

  it('shows a starting page and fails health while the web server is down', async () => {
    await web.close();
    const page = await fetch(`http://${base}/`);
    expect(page.status).toBe(503);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await page.text()).toContain('Darkbeacon is starting');
    const health = await fetch(`http://${base}/api/health`);
    expect(health.status).toBe(503);
    expect(await health.json()).toMatchObject({ error: { code: 'unavailable' } });
  });
});

describe('forwardUpgrade', () => {
  const cleanup: (() => void)[] = [];
  afterEach(() => {
    for (const close of cleanup.splice(0)) close();
  });

  const listen = (server: Server) =>
    new Promise<string>((resolve) =>
      server.listen(0, '127.0.0.1', () => resolve(`127.0.0.1:${(server.address() as AddressInfo).port}`)),
    );

  /** A web server that takes upgrades and never answers them. */
  const silentWebServer = async () => {
    const held: Socket[] = [];
    const ended = new Set<Socket>();
    const server = createServer();
    server.on('upgrade', (_req, socket: Socket) => {
      held.push(socket);
      socket.on('error', () => {});
      socket.on('end', () => ended.add(socket));
      socket.on('close', () => ended.add(socket));
    });
    const address = await listen(server);
    cleanup.push(() => {
      for (const socket of held) socket.destroy();
      server.close();
    });
    return { held, ended, origin: `http://${address}` };
  };

  const front = async (origin: string, answerMs?: number) => {
    const server = createServer();
    server.on('upgrade', (req, socket: Duplex, head: Buffer) =>
      forwardUpgrade(req, socket, head, { origin }, answerMs),
    );
    const address = await listen(server);
    cleanup.push(() => {
      server.closeAllConnections();
      server.close();
    });
    return address;
  };

  it('closes the socket to the web server when the client goes away', async () => {
    const web = await silentWebServer();
    const base = await front(web.origin);
    const [host, port] = base.split(':');
    const client = connect(Number(port), host);
    client.on('error', () => {});
    client.write(
      `GET /_next/hmr HTTP/1.1\r\nhost: ${base}\r\nconnection: Upgrade\r\nupgrade: websocket\r\n` +
        'sec-websocket-version: 13\r\nsec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
    );
    await vi.waitFor(() => expect(web.held).toHaveLength(1));
    client.destroy();
    await vi.waitFor(() => expect(web.ended.has(web.held[0]!)).toBe(true), { timeout: 2_000 });
  });

  it('closes both sockets when the web server does not answer in time', async () => {
    const web = await silentWebServer();
    const base = await front(web.origin, 200);
    const { answer, closed } = await rawUpgrade(base, 'GET', '/_next/hmr');
    expect(closed).toBe(true);
    expect(answer).toBe('');
    await vi.waitFor(() => expect(web.ended.has(web.held[0]!)).toBe(true), { timeout: 2_000 });
  });
});

describe('contentSecurityPolicy', () => {
  const request = (headers: Record<string, string>) =>
    ({ headers, socket: {} }) as unknown as IncomingMessage;

  it('allows the theme script by the hash of the very script the layout inlines', () => {
    const hash = createHash('sha256').update(themeHeadScript).digest('base64');
    expect(THEME_SCRIPT_HASH).toBe(`'sha256-${hash}'`);
  });

  it('never allows inline scripts or eval outside the development server', () => {
    const policy = contentSecurityPolicy(request({ host: 'map.example.com' }), 'bm9uY2U=', {
      analytics: true,
      connect: ['https://hub.example.com'],
    });
    const scripts = policy.split('; ').find((d) => d.startsWith('script-src '))!;
    expect(scripts).not.toMatch(/unsafe-inline|unsafe-eval|strict-dynamic|\*(?!\.)/);
    expect(scripts).toBe(
      `script-src 'self' 'nonce-bm9uY2U=' ${THEME_SCRIPT_HASH} https://*.googletagmanager.com`,
    );
    expect(policy).toContain(
      "connect-src 'self' ws://map.example.com https://hub.example.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com ipc: http://ipc.localhost",
    );
    expect(policy).toContain(
      "img-src 'self' data: blob: https://images.evetech.net https://cdn.discordapp.com https://*.google-analytics.com https://*.googletagmanager.com",
    );
    const dev = contentSecurityPolicy(request({ host: 'localhost:3000' }), 'bm9uY2U=', { dev: true });
    expect(dev).toContain(`script-src 'self' 'nonce-bm9uY2U=' ${THEME_SCRIPT_HASH} 'unsafe-eval';`);
  });

  it('names the socket over wss behind TLS, and ignores a Host header that is not one', () => {
    const tls = contentSecurityPolicy(
      request({ host: 'map.example.com', 'x-forwarded-proto': 'https' }),
      'bm9uY2U=',
    );
    expect(tls).toContain("connect-src 'self' wss://map.example.com ipc:");
    const odd = contentSecurityPolicy(request({ host: "x; script-src 'unsafe-inline'" }), 'bm9uY2U=');
    expect(odd).toContain("connect-src 'self' ipc:");
    expect(odd).not.toContain('unsafe-inline;');
  });

  it('reads Google Analytics, the support hub and the development server from the environment', () => {
    const config = { ...parseEnv({ NODE_ENV: 'test', PUBLIC_URL: 'https://map.example.com' }) };
    expect(pagePolicy(config, {})).toEqual({
      analytics: false,
      connect: ['https://app.darkbeacon.space'],
      dev: false,
    });
    expect(
      pagePolicy(config, {
        GA_MEASUREMENT_ID: 'G-ABC123',
        SUPPORT_HUB_URL: 'off',
        WEB_UPSTREAM: 'http://127.0.0.1:3001',
      }),
    ).toEqual({ analytics: true, connect: [], dev: true });
    // The hub on this instance itself: 'self' already covers it.
    expect(pagePolicy(config, { SUPPORT_HUB_URL: 'https://map.example.com' }).connect).toEqual([]);
  });
});
