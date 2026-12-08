/**
 * Paces the bot's requests so one busy server never spends what the others need. Discord limits a
 * bot to 50 requests a second overall and each channel's messages to about 5 every 5 seconds
 * (https://docs.discord.com/developers/topics/rate-limits); a public bot posts into many unrelated
 * servers, so messages are also capped per server. Windows slide; a bucket Discord reports empty
 * (`X-RateLimit-Remaining: 0`, a 429) is closed until it resets.
 *
 * In process only: background posting runs on the leader replica alone.
 */
export interface PacerLimits {
  /** Requests a second across every server (under Discord's 50). */
  globalPerSecond: number;
  /** Messages per server in `windowMs`. */
  perGuild: number;
  /** Messages per channel in `windowMs`. */
  perChannel: number;
  windowMs: number;
}

export const DEFAULT_PACER_LIMITS: PacerLimits = {
  globalPerSecond: 40,
  perGuild: 10,
  perChannel: 5,
  windowMs: 5_000,
};

/** Keys whose windows are kept at most; the oldest idle ones go first. */
const MAX_KEYS = 10_000;

export class DiscordPacer {
  private readonly sent = new Map<string, number[]>();
  private readonly closed = new Map<string, number>();

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly limits: PacerLimits = DEFAULT_PACER_LIMITS,
  ) {}

  /**
   * Asks to send a request counted against these buckets (`global`, `guild:<id>`,
   * `channel:<id>`): 0 means go (it is counted), otherwise how many ms until it may.
   */
  take(keys: readonly string[]): number {
    const now = this.now();
    let wait = 0;
    for (const key of keys) wait = Math.max(wait, this.waitFor(key, now));
    if (wait > 0) return wait;
    for (const key of keys) {
      const list = this.sent.get(key) ?? [];
      list.push(now);
      this.sent.set(key, list);
    }
    if (this.sent.size > MAX_KEYS) this.prune(now);
    return 0;
  }

  /** Discord says the bucket is empty until `until` (epoch ms). */
  close(key: string, until: number): void {
    this.closed.set(key, Math.max(until, this.closed.get(key) ?? 0));
  }

  private waitFor(key: string, now: number): number {
    const closedUntil = this.closed.get(key);
    if (closedUntil !== undefined) {
      if (closedUntil > now) return closedUntil - now;
      this.closed.delete(key);
    }
    const [limit, windowMs] = this.limitOf(key);
    const list = (this.sent.get(key) ?? []).filter((at) => now - at < windowMs);
    if (list.length === 0) this.sent.delete(key);
    else this.sent.set(key, list);
    return list.length < limit ? 0 : list[0]! + windowMs - now;
  }

  private limitOf(key: string): [number, number] {
    if (key === 'global') return [this.limits.globalPerSecond, 1_000];
    if (key.startsWith('guild:')) return [this.limits.perGuild, this.limits.windowMs];
    return [this.limits.perChannel, this.limits.windowMs];
  }

  private prune(now: number): void {
    for (const [key, list] of this.sent) {
      const [, windowMs] = this.limitOf(key);
      if (list.every((at) => now - at >= windowMs)) this.sent.delete(key);
    }
  }
}
