import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { SESSION_TTL_MS, type PendingAuth } from '@darkbeacon/identity';
import type { SecretBox } from '../../adapters/identity/secret-box.js';
import type { RequestLike } from '../../platform/actor.js';

/**
 * The session cookie over HTTPS. `__Host-` makes the browser keep it to this host, Secure and
 * Path=/: no sibling subdomain can set it, shadow it or add a second one (cookie tossing).
 */
export const HOST_SESSION_COOKIE = '__Host-dbk_session';
/**
 * The session cookie over plain HTTP (local development: `__Host-` needs Secure), and its name over
 * HTTPS before `__Host-`: still read, and moved to the new name with the next answer.
 */
export const SESSION_COOKIE = 'dbk_session';
/**
 * The session cookie's name before the rename to Darkbeacon. Still read so nobody is signed out by the
 * upgrade; it is never set again and lapses with its 30-day Max-Age.
 */
export const LEGACY_SESSION_COOKIE = 'ww_session';
/**
 * Demo mode only: set when someone signs out, so the web app shows the sign-in page (with
 * "Explore the demo") instead of signing them straight back in. Lasts the browser session and is
 * cleared by the next demo sign-in.
 */
export const DEMO_OPT_OUT_COOKIE = 'dbk_demo_out';
/** Holds the sealed state of an OAuth round trip; scoped to /api/auth. */
export const PENDING_COOKIE = 'dbk_oauth';

export interface CookieOptions {
  /** Omitted: a browser-session cookie. */
  maxAgeSeconds?: number;
  path?: string;
  secure: boolean;
  /** Default true; false only for values page scripts must read (the theme choice). */
  httpOnly?: boolean;
}

/** Every value the Cookie header holds under `name`, in order (another host of the site can add one). */
export function readCookieValues(request: RequestLike, name: string): string[] {
  const header = request.headers.cookie;
  const raw = Array.isArray(header) ? header.join('; ') : header;
  if (!raw) return [];
  const values: string[] = [];
  for (const part of raw.split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) {
      try {
        values.push(decodeURIComponent(part.slice(at + 1).trim()));
      } catch {
        // A value that is not valid percent-encoding is nobody's.
      }
    }
  }
  return values;
}

export function readCookie(request: RequestLike, name: string): string | null {
  return readCookieValues(request, name)[0] ?? null;
}

/** The name the session cookie is set under: `__Host-` over HTTPS, the plain one over HTTP. */
export function sessionCookieName(secure: boolean): string {
  return secure ? HOST_SESSION_COOKIE : SESSION_COOKIE;
}

/**
 * The session token. The `__Host-` cookie when the browser has it: only this host can have set it.
 * Else a name from before (`dbk_session`, then `ww_session`); when the header holds two different
 * values under it, one came from elsewhere (a sibling subdomain tossing its own in), and neither
 * counts. The browser sends the longer path first, so taking the first would take the tossed one.
 */
export function readSessionCookie(request: RequestLike): string | null {
  const host = readCookieValues(request, HOST_SESSION_COOKIE)[0];
  if (host) return host;
  for (const name of [SESSION_COOKIE, LEGACY_SESSION_COOKIE]) {
    const values = [...new Set(readCookieValues(request, name))];
    if (values.length > 0) return values.length === 1 ? values[0]! : null;
  }
  return null;
}

/**
 * Over HTTPS, a session still under a name from before `__Host-` moves to it with the next answer:
 * the same token under the new name, the old names cleared. Nobody is signed out. Nothing once the
 * browser has the new one, over plain HTTP, or when the old values disagree (see `readSessionCookie`).
 */
export function sessionCookieUpgrade(request: RequestLike, secure: boolean): string[] {
  if (!secure || readCookieValues(request, HOST_SESSION_COOKIE).length > 0) return [];
  const token = readSessionCookie(request);
  if (!token) return [];
  return [
    serializeCookie(HOST_SESSION_COOKIE, token, { maxAgeSeconds: SESSION_TTL_MS / 1000, secure: true }),
    ...[SESSION_COOKIE, LEGACY_SESSION_COOKIE]
      .filter((name) => readCookieValues(request, name).length > 0)
      .map((name) => clearCookie(name, { secure: true })),
  ];
}

/**
 * Moves sessions to the `__Host-` cookie on API answers (pages: the web proxy does it). Whatever a
 * route sets afterwards (a sign-in, a sign-out) comes later in the header and wins.
 */
export function installSessionCookieUpgrade(app: NestFastifyApplication, secure: boolean): void {
  if (!secure) return;
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', async (request, reply) => {
      const cookies = sessionCookieUpgrade(request, true);
      if (cookies.length > 0) void reply.header('set-cookie', cookies);
    });
}

/** Clears the session under every name it has had. */
export function clearSessionCookies(secure: boolean): string[] {
  return [
    ...(secure ? [clearCookie(HOST_SESSION_COOKIE, { secure })] : []),
    clearCookie(SESSION_COOKIE, { secure }),
    clearCookie(LEGACY_SESSION_COOKIE, { secure }),
  ];
}

/**
 * A new session's cookie, under the name for this scheme; over HTTPS the name from before is
 * cleared with it, so it cannot linger beside the new one.
 */
export function newSessionCookies(token: string, secure: boolean): string[] {
  return [
    serializeCookie(sessionCookieName(secure), token, { maxAgeSeconds: SESSION_TTL_MS / 1000, secure }),
    ...(secure ? [clearCookie(SESSION_COOKIE, { secure })] : []),
  ];
}

/**
 * httpOnly (unless asked otherwise), SameSite=Lax: sent on top-level navigations (OAuth
 * callbacks), never on cross-site POSTs.
 */
export function serializeCookie(name: string, value: string, options: CookieOptions): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path ?? '/'}`,
    ...(options.maxAgeSeconds !== undefined ? [`Max-Age=${options.maxAgeSeconds}`] : []),
    ...(options.httpOnly === false ? [] : ['HttpOnly']),
    'SameSite=Lax',
  ];
  if (options.secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearCookie(name: string, options: Omit<CookieOptions, 'maxAgeSeconds'>): string {
  return serializeCookie(name, '', { ...options, maxAgeSeconds: 0 });
}

export function sealPending(box: SecretBox, pending: PendingAuth): string {
  return box.seal(JSON.stringify(pending));
}

export function openPending(box: SecretBox, sealed: string | null): PendingAuth | null {
  if (!sealed) return null;
  const json = box.open(sealed);
  if (!json) return null;
  try {
    return JSON.parse(json) as PendingAuth;
  } catch {
    return null;
  }
}
