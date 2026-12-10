import { createHash, randomBytes } from 'node:crypto';
import {
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { Duplex } from 'node:stream';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { themeHeadScript } from '@darkbeacon/theme-sdk';
import { clientAddress, isLoopback } from '../platform/client-address.js';

/** Where the web app's server (Next.js) answers, e.g. `http://127.0.0.1:41234`. */
export interface WebUpstream {
  readonly origin: string;
}

/** OAuth metadata documents served by Nest (RFC 8414, RFC 9728). */
export const WELL_KNOWN_PATHS = [
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-authorization-server',
  '/.well-known/openid-configuration',
];

/** `/api` and everything below it belongs to Nest, and so do the MCP endpoint and the OAuth metadata. */
export function isApiPath(url: string): boolean {
  const path = url.split('?')[0]!;
  return path === '/api' || path.startsWith('/api/') || path === '/mcp' || WELL_KNOWN_PATHS.includes(path);
}

/** The realtime socket, handled by the Nest gateway. */
export function isRealtimePath(url: string): boolean {
  return url === '/ws' || url.startsWith('/ws?');
}

/**
 * The dev server's hot reload socket (`/_next/hmr`, `/_next/webpack-hmr` before Next 16): the
 * only upgrade the web server answers. Pages never upgrade.
 */
export function isHotReloadPath(url: string): boolean {
  const path = url.split('?')[0]!;
  return path === '/_next/hmr' || path === '/_next/webpack-hmr';
}

/** How long the web server has to answer an upgrade before both sockets are closed. */
export const UPGRADE_ANSWER_MS = 10_000;

/** Headers that describe one connection and must not be passed on (RFC 9110 7.6.1). */
const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'upgrade',
];

function forwardedHeaders(req: IncomingMessage, keepUpgrade: boolean, policy?: string): IncomingHttpHeaders {
  const headers: IncomingHttpHeaders = { ...req.headers };
  for (const name of HOP_BY_HOP)
    if (!(keepUpgrade && (name === 'upgrade' || name === 'connection'))) delete headers[name];
  // Next.js takes the nonce for the scripts it writes from the policy in the request; never
  // from one the client sent.
  delete headers['content-security-policy'];
  delete headers['content-security-policy-report-only'];
  if (policy) headers['content-security-policy'] = policy;
  const address = req.socket.remoteAddress;
  const prior = req.headers['x-forwarded-for'];
  if (address) headers['x-forwarded-for'] = prior ? `${String(prior)}, ${address}` : address;
  // The host is the one this request was sent to: a client-supplied x-forwarded-host could name
  // any site. A reverse proxy in front keeps the visitor's Host (as Caddy does, or nginx with
  // `proxy_set_header Host $host`). The scheme a TLS-terminating proxy reports is kept, but only
  // as http or https: it cannot point anywhere else.
  if (req.headers.host) headers['x-forwarded-host'] = req.headers.host;
  else delete headers['x-forwarded-host'];
  headers['x-forwarded-proto'] = requestScheme(req);
  return headers;
}

/** The scheme the visitor used: what a TLS-terminating proxy reports (http or https only), else the socket's. */
function requestScheme(req: IncomingMessage): 'http' | 'https' {
  const proto = String(req.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  if (proto === 'https' || proto === 'http') return proto;
  return (req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http';
}

/** Two years, as the apex site sends; no includeSubDomains, so other hosts of the domain are not bound. */
export const HSTS = 'max-age=63072000';

/**
 * What the pages load from beyond their own origin, from the instance's environment. Everything
 * else (scripts, styles, fonts, the service worker, the socket) comes from the origin itself.
 */
export interface PagePolicy {
  /** Google Analytics is on (`GA_MEASUREMENT_ID`): gtag.js and where it reports, after consent. */
  analytics?: boolean;
  /** Other origins the pages fetch from: the support hub's unread count. */
  connect?: readonly string[];
  /** The development server (`next dev`): React evaluates code there to rebuild server stacks. */
  dev?: boolean;
}

/**
 * The one inline script of the static shells (the theme, applied before the first paint), allowed
 * by its hash: the shells are built once, so they cannot carry a per-request nonce. Next.js writes
 * no inline script of its own (`experimental.externalBrowserRuntime` in apps/web/next.config.ts).
 */
export const THEME_SCRIPT_HASH = `'sha256-${createHash('sha256').update(themeHeadScript).digest('base64')}'`;

/** CCP's image server (portraits, logos, ship renders) and Discord's (avatars, server icons). */
const IMAGE_HOSTS = ['https://images.evetech.net', 'https://cdn.discordapp.com'];

/** Google Analytics 4 as Google documents it for a Content-Security-Policy. */
const GOOGLE_ANALYTICS = {
  script: ['https://*.googletagmanager.com'],
  image: ['https://*.google-analytics.com', 'https://*.googletagmanager.com'],
  connect: [
    'https://*.google-analytics.com',
    'https://*.analytics.google.com',
    'https://*.googletagmanager.com',
  ],
};

/** The native apps' bridge to the app around the page (Tauri's IPC, docs/native.md). */
const NATIVE_IPC = ['ipc:', 'http://ipc.localhost'];

/** A Host header fit to name the socket's origin in the policy (and nothing else). */
const HOST = /^(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/;

/** A fresh nonce for one page answer. */
export function pageNonce(): string {
  return randomBytes(16).toString('base64');
}

/**
 * The Content-Security-Policy of a page: scripts only from this origin, the nonce Next.js puts on
 * what it writes during the request and the theme script's hash (plus gtag.js where Google
 * Analytics is on); no eval outside the development server. Styles may be inline (React's
 * `style` attributes, Sonner's and Vaul's style tags, a theme package's CSS). Images from this
 * origin, data and blob URLs, CCP and Discord. Fetches and the socket go to this origin only, the
 * support hub and Google Analytics aside. No plugins, no `<base>`, forms post here, and no other
 * site may frame a page.
 */
export function contentSecurityPolicy(req: IncomingMessage, nonce: string, policy: PagePolicy = {}): string {
  const ga = policy.analytics === true;
  const host = String(req.headers.host ?? '');
  // 'self' covers the socket in current browsers; older WebKit needs its ws(s) origin named.
  const socket = HOST.test(host) ? [`${requestScheme(req) === 'https' ? 'wss' : 'ws'}://${host}`] : [];
  const list = (...parts: ReadonlyArray<readonly string[] | string>) => parts.flat().join(' ');
  return [
    "default-src 'self'",
    `script-src ${list(
      "'self'",
      `'nonce-${nonce}'`,
      THEME_SCRIPT_HASH,
      ga ? GOOGLE_ANALYTICS.script : [],
      policy.dev ? ["'unsafe-eval'"] : [],
    )}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${list("'self'", 'data:', 'blob:', IMAGE_HOSTS, ga ? GOOGLE_ANALYTICS.image : [])}`,
    "font-src 'self' data:",
    `connect-src ${list(
      "'self'",
      socket,
      policy.connect ?? [],
      ga ? GOOGLE_ANALYTICS.connect : [],
      NATIVE_IPC,
    )}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * Headers every page answer carries: the Content-Security-Policy above (which also says no other
 * site may frame a page: a sibling subdomain is the same site, so the session cookie would go
 * along and the framed map or admin page would be signed in). A page served over HTTPS also tells
 * the browser to use HTTPS only for this host from then on (HSTS; browsers ignore it over plain
 * HTTP). A Content-Security-Policy of the web server is kept beside this one.
 */
export function pageSecurityHeaders(
  req: IncomingMessage,
  policy: string,
  upstreamPolicy?: string | string[],
): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {
    'x-frame-options': 'DENY',
    'content-security-policy': upstreamPolicy ? [policy, upstreamPolicy].flat() : policy,
  };
  if (requestScheme(req) === 'https') headers['strict-transport-security'] = HSTS;
  return headers;
}

/** Shown while the web server is (re)starting, instead of a blank page or a bare 502. */
const UNAVAILABLE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="2"><meta name="color-scheme" content="light dark"><title>Darkbeacon</title><style>body{font:14px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0}p{opacity:.7}</style></head><body><main><h1>Darkbeacon is starting</h1><p>This page reloads by itself in a moment.</p></main></body></html>`;

/**
 * Forwards one HTTP request to the web server and streams the answer back as it comes, so
 * streamed (Suspense) HTML reaches the browser chunk by chunk.
 */
/** A session cookie set by an answer, under any of its names (`__Host-dbk_session` included). */
const SESSION_SET_COOKIE = /^(?:__Host-)?(?:dbk|ww)_session=/;

export function forwardRequest(
  req: IncomingMessage,
  res: ServerResponse,
  upstream: WebUpstream,
  onError: (error: Error) => void = () => {},
  pagePolicy: PagePolicy = {},
  /** Cookies to add to the answer (the session moving to `__Host-`), unless it sets a session itself. */
  cookies: (req: IncomingMessage) => string[] = () => [],
): void {
  const target = new URL(upstream.origin);
  const policy = contentSecurityPolicy(req, pageNonce(), pagePolicy);
  const outgoing = httpRequest(
    {
      hostname: target.hostname,
      port: target.port,
      method: req.method,
      path: req.url,
      headers: forwardedHeaders(req, false, policy),
    },
    (answer) => {
      const headers = { ...answer.headers };
      for (const name of HOP_BY_HOP) delete headers[name];
      Object.assign(headers, pageSecurityHeaders(req, policy, answer.headers['content-security-policy']));
      const set = answer.headers['set-cookie'] ?? [];
      if (!set.some((c) => SESSION_SET_COOKIE.test(c))) {
        const extra = cookies(req);
        if (extra.length > 0) headers['set-cookie'] = [...set, ...extra];
      }
      res.writeHead(answer.statusCode ?? 502, answer.statusMessage, headers);
      // Push every chunk out at once: the shell must not wait for the streamed parts.
      res.flushHeaders();
      answer.pipe(res);
      answer.on('error', () => res.destroy());
    },
  );
  outgoing.on('error', (error) => {
    onError(error);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(503, {
      ...pageSecurityHeaders(req, policy),
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'retry-after': '2',
    });
    res.end(UNAVAILABLE_PAGE);
  });
  res.on('close', () => {
    if (!res.writableFinished) outgoing.destroy();
  });
  req.pipe(outgoing);
}

/** Forwards a WebSocket upgrade (the dev server's hot reload) to the web server. */
export function forwardUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  upstream: WebUpstream,
  answerMs: number = UPGRADE_ANSWER_MS,
): void {
  const target = new URL(upstream.origin);
  const outgoing = httpRequest({
    hostname: target.hostname,
    port: target.port,
    method: req.method,
    path: req.url,
    headers: forwardedHeaders(req, true),
  });
  // A detached socket has no server timeouts: an upgrade the web server never answers, or a
  // client that goes away, must not keep a socket open on either side.
  const timer = setTimeout(() => {
    outgoing.destroy();
    socket.destroy();
  }, answerMs);
  timer.unref();
  const giveUp = () => {
    clearTimeout(timer);
    outgoing.destroy();
    socket.destroy();
  };
  // Until the web server answers, a client has nothing to send. Reading anyway is what notices
  // one that goes away: a detached socket is paused and half-open, so it would never close.
  const discard = () => {};
  socket.on('data', discard);
  socket.on('end', giveUp);
  socket.on('error', giveUp);
  socket.on('close', giveUp);
  outgoing.on('error', () => socket.destroy());
  outgoing.on('response', (answer) => {
    clearTimeout(timer);
    // Refused upgrade: pass the status on and close.
    socket.end(`HTTP/1.1 ${answer.statusCode} ${answer.statusMessage}\r\nconnection: close\r\n\r\n`);
    answer.resume();
  });
  outgoing.on('upgrade', (answer, upstreamSocket, upstreamHead) => {
    clearTimeout(timer);
    socket.off('data', discard);
    socket.off('end', giveUp);
    const lines = [`HTTP/1.1 101 ${answer.statusMessage ?? 'Switching Protocols'}`];
    for (let i = 0; i < answer.rawHeaders.length; i += 2)
      lines.push(`${answer.rawHeaders[i]}: ${answer.rawHeaders[i + 1]}`);
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (upstreamHead.length > 0) socket.write(upstreamHead);
    upstreamSocket.on('error', () => socket.destroy());
    upstreamSocket.on('close', () => socket.destroy());
    socket.on('close', () => upstreamSocket.destroy());
    upstreamSocket.pipe(socket).pipe(upstreamSocket);
  });
  if (head.length > 0) outgoing.write(head);
  outgoing.end();
}

/** Takes one page request from a client address's budget (the rate limiter's `take`). */
export type PageLimit = (ip: string) => { ok: true } | { ok: false; retryAfterSeconds: number };

/** Content-hashed build output: cheap to serve, many per page, never rendered. Not counted. */
export function isBuildAsset(url: string): boolean {
  return url.startsWith('/_next/static/');
}

/**
 * Makes Nest the one front door: `/api` and the server's other routes stay with Nest, `/ws`
 * with the realtime gateway, and everything else (pages, their assets, streamed HTML and the
 * dev server's hot reload) goes to the web server. Without an upstream only the API is served.
 *
 * Page requests (renders, route handlers, RSC payloads) count against `limit` per client address
 * like API requests do: Nest's guards never see them, and the API calls a render makes come from
 * loopback, which is not counted. Build assets and the server's own loopback requests are free.
 *
 * Call before `app.init()`; `installUpgradeRouting` runs after it, once the gateway listens.
 */
export function installWebProxy(
  app: NestFastifyApplication,
  upstream: WebUpstream | null,
  onError?: (error: Error) => void,
  limit: PageLimit | null = null,
  pagePolicy: PagePolicy = {},
  cookies?: (req: IncomingMessage) => string[],
): void {
  if (!upstream) return;
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, reply, done) => {
      // Routes of this server (the API, /metrics) answer here; everything no route matches goes on.
      if (isApiPath(request.url) || !request.is404) return done();
      if (limit && !isBuildAsset(request.url)) {
        const ip = clientAddress(request.raw.socket.remoteAddress, request.headers['x-forwarded-for']);
        const budget = ip && !isLoopback(ip) ? limit(ip) : null;
        if (budget && !budget.ok) {
          void reply
            .status(429)
            .header('retry-after', String(budget.retryAfterSeconds))
            .header('cache-control', 'no-store')
            .type('text/plain; charset=utf-8')
            .send('Too many requests from this address; slow down');
          return;
        }
      }
      // The request body is not parsed: it is streamed to the web server untouched.
      void reply.hijack();
      forwardRequest(request.raw, reply.raw, upstream, onError, pagePolicy, cookies);
    });
}

/** Answers an upgrade nobody takes and closes the socket (it has left the HTTP server). */
function refuseUpgrade(socket: Duplex): void {
  socket.on('error', () => socket.destroy());
  socket.end('HTTP/1.1 404 Not Found\r\nconnection: close\r\ncontent-length: 0\r\n\r\n', () =>
    socket.destroy(),
  );
}

/**
 * The gateway's upgrade listener closes every socket that is not `/ws`; this puts a router in
 * front of it so the dev server's hot reload reaches the web server. Node hands every request
 * with `Upgrade` here, whatever its method or path, so any other one is refused at once: it
 * would otherwise wait forever on a web server that does not upgrade pages.
 */
export function installUpgradeRouting(server: Server, upstream: WebUpstream | null): void {
  if (!upstream) return;
  const gateway = server.listeners('upgrade') as ((
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) => void)[];
  server.removeAllListeners('upgrade');
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = req.url ?? '/';
    if (isRealtimePath(url)) for (const listener of gateway) listener.call(server, req, socket, head);
    else if (isHotReloadPath(url)) forwardUpgrade(req, socket, head, upstream);
    else refuseUpgrade(socket);
  });
}
