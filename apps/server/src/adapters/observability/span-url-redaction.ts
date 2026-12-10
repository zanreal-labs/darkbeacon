import { SpanKind } from '@opentelemetry/api';
import type { Span, SpanProcessor } from '@opentelemetry/sdk-trace';
import { HIDDEN, fingerprint, redactUrl } from '@darkbeacon/shared';

/** Attributes that carry a whole URL, a path (fastify's has the query too), or a query. */
const FULL = ['url.full', 'http.url'];
const PATH = ['url.path', 'http.target'];
const QUERY = ['url.query'];

/**
 * Paths whose next segment is a capability: anyone holding it reads the public map or the
 * shared route. `/api/public/jumps/universe` is a fixed route, not a token.
 */
const CAPABILITY = /^(\/api(?:\/v1)?\/public\/(?:maps|jumps)|\/p|\/j)\/(?!universe(?:[/?#]|$))[^/?#]+/;

/**
 * A served path as it may go into telemetry: the query dropped (OAuth `code` and `state`,
 * invite tokens) and a public link's token replaced by `:token`.
 */
function redactServedPath(path: string): string {
  return path.split(/[?#]/, 1)[0]!.replace(CAPABILITY, '$1/:token');
}

/** A called URL's path: only a fingerprint, as in `redactUrl` (webhook and push URLs carry their credential). */
function redactCalledPath(path: string): string {
  return path === '/' ? path : `/… (${fingerprint(path)})`;
}

function redactServedUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${redactServedPath(parsed.pathname)}`;
  } catch {
    return `${HIDDEN} (${fingerprint(url)})`;
  }
}

/**
 * Rewrites the URL attributes of every span before it is exported. A call out (a client span:
 * Discord and map webhooks, Web Push, ESI) keeps only its origin, since the credential of a
 * webhook or push subscription is in its path. A request served keeps its path without the
 * query and without a public link's token. `http.route`, the route's pattern, stays as it is.
 */
export class SpanUrlRedactor implements SpanProcessor {
  onStart(): void {}

  onEnding(span: Span): void {
    const client = span.kind === SpanKind.CLIENT;
    const attributes = span.attributes;
    for (const key of FULL) {
      const value = attributes[key];
      if (typeof value === 'string')
        span.setAttribute(key, client ? redactUrl(value) : redactServedUrl(value));
    }
    for (const key of PATH) {
      const value = attributes[key];
      if (typeof value === 'string')
        span.setAttribute(key, client ? redactCalledPath(value) : redactServedPath(value));
    }
    for (const key of QUERY) {
      if (typeof attributes[key] === 'string' && attributes[key] !== '') span.setAttribute(key, HIDDEN);
    }
  }

  onEnd(): void {}

  async forceFlush(): Promise<void> {}

  async shutdown(): Promise<void> {}
}
