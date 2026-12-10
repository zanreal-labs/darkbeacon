/** Most keys a limit keeps; the oldest go first. */
const MAX_KEYS = 10_000;
const WINDOW_MS = 60_000;

/**
 * How often one account may ping one map (bell pings and rally pings, each with its own limit): at most `perMinute` in any 60 seconds (a sliding
 * window). In memory, per server process: a restart forgets who was close to the limit.
 */
export class PingLimit {
  private readonly sent = new Map<string, number[]>();

  constructor(private readonly perMinute: number) {}

  /** Seconds until `key` may send again at `now`; 0 when it may now. */
  wait(key: string, now: number): number {
    const recent = (this.sent.get(key) ?? []).filter((at) => now - at < WINDOW_MS);
    if (recent.length < this.perMinute) return 0;
    return Math.max(1, Math.ceil((recent[recent.length - this.perMinute]! + WINDOW_MS - now) / 1000));
  }

  /** Counts a ping of `key` sent at `now`. */
  record(key: string, now: number): void {
    const recent = (this.sent.get(key) ?? []).filter((at) => now - at < WINDOW_MS);
    recent.push(now);
    this.sent.delete(key);
    this.sent.set(key, recent);
    if (this.sent.size > MAX_KEYS) {
      const oldest = this.sent.keys().next().value;
      if (oldest !== undefined) this.sent.delete(oldest);
    }
  }
}
