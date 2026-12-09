import type { Clock } from '@darkbeacon/core';
import type { EsiResponseStore, StoredEsiResponse } from './kysely-esi-responses.js';

/**
 * ESI answers kept per character (whose login asked; 0 for public routes) and URL until ESI's
 * `Expires`, also across restarts: a fresh one is served without asking, an expired one is asked
 * again with its ETag (`If-None-Match`; a 304 serves it again until the new `Expires`). Only 200s
 * with an `Expires` (or `max-age`) are kept; anything else passes through as ESI sent it.
 */
export class EsiAnswerCache {
  private saves = 0;

  constructor(
    private readonly store: EsiResponseStore,
    private readonly clock: Clock,
  ) {}

  async get(
    characterId: number,
    url: string,
    send: (etag?: string) => Promise<Response | null>,
  ): Promise<Response | null> {
    const now = this.clock.now();
    const known = await this.store.get(characterId, url).catch(() => null);
    if (known && now < known.expiresAt) return replay(known);
    const response = await send(known?.etag ?? undefined);
    if (!response) return null;
    if (response.status === 304 && known) {
      const again = { ...known, expiresAt: freshUntil(response.headers, now), checkedAt: now };
      await this.keep(again, now);
      return replay(again);
    }
    const until = freshUntil(response.headers, now);
    if (response.status !== 200 || until <= now) return response;
    const body = await response.text();
    await this.keep(
      { characterId, url, body, etag: response.headers.get('etag'), expiresAt: until, checkedAt: now },
      now,
    );
    return new Response(body, { status: 200, headers: response.headers });
  }

  /** Stores an answer; now and then forgets those expired days ago. */
  private async keep(answer: StoredEsiResponse, now: number): Promise<void> {
    await this.store.save(answer).catch(() => undefined);
    if (++this.saves % PRUNE_EVERY === 0) await this.store.prune(now - KEEP_EXPIRED_MS).catch(() => 0);
  }
}

/**
 * Expired answers are kept this long for their ETag: the structure scan asks each system again a
 * day later, and a 304 is cheaper than a new answer.
 */
const KEEP_EXPIRED_MS = 3 * 24 * 60 * 60_000;
/** Kept answers are pruned once every this many saves. */
const PRUNE_EVERY = 500;

/** The character an EVE access token belongs to (its `sub`), null when it is not one. */
export function tokenCharacter(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as {
      sub?: unknown;
    };
    const match = typeof payload.sub === 'string' ? /^CHARACTER:EVE:(\d+)$/.exec(payload.sub) : null;
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

/** `Expires` relative to the answer's own `Date` (clock skew does not matter), else `max-age`, else now. */
function freshUntil(headers: Headers, now: number): number {
  const expires = Date.parse(headers.get('expires') ?? '');
  if (!Number.isNaN(expires)) {
    const date = Date.parse(headers.get('date') ?? '');
    return Number.isNaN(date) ? expires : now + Math.max(0, expires - date);
  }
  const maxAge = /max-age=(\d+)/.exec(headers.get('cache-control') ?? '');
  return maxAge ? now + Number(maxAge[1]) * 1000 : now;
}

function replay(answer: StoredEsiResponse): Response {
  return new Response(answer.body, {
    status: 200,
    headers: { 'content-type': 'application/json', ...(answer.etag ? { etag: answer.etag } : {}) },
  });
}
