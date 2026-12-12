import { HttpError } from "../../exec";

// Sliding-window counters in memory, for sign-in attempts per IP and per email address.
// One main process serves sign-in, so memory is enough; a restart forgets the counts.

export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private max: number,
    private windowMs: number,
    private now: () => number = Date.now,
  ) {}

  /** How many hits `key` has in the window. */
  count(key: string): number {
    return this.recent(key).length;
  }

  /** Records a hit; false when `key` was already at the limit (the hit isn't recorded then). */
  hit(key: string): boolean {
    const r = this.recent(key);
    if (r.length >= this.max) return false;
    r.push(this.now());
    this.hits.set(key, r);
    if (this.hits.size > 50_000) this.sweep();
    return true;
  }

  /** Throws 429 when over the limit. */
  take(key: string, message = "too many sign-in attempts: wait a few minutes and try again") {
    if (!this.hit(key)) throw new HttpError(429, message);
  }

  reset(key: string) {
    this.hits.delete(key);
  }

  private recent(key: string): number[] {
    const since = this.now() - this.windowMs;
    const r = (this.hits.get(key) ?? []).filter((t) => t > since);
    if (r.length) this.hits.set(key, r);
    else this.hits.delete(key);
    return r;
  }

  private sweep() {
    for (const k of [...this.hits.keys()]) this.recent(k);
  }
}

const MIN = 60_000;

/** The sign-in limits. Tests swap in their own with `setLimits`. */
export let limits = makeLimits();

export function makeLimits(now: () => number = Date.now) {
  return {
    /** Sign-in starts, callbacks and code checks from one IP. */
    ip: new RateLimiter(30, 10 * MIN, now),
    /** Emails sent to one address. */
    emailSend: new RateLimiter(5, 15 * MIN, now),
    /** Wrong codes or links for one address. */
    emailFail: new RateLimiter(10, 15 * MIN, now),
    /** Failed sign-ins from one IP (bad state, refused profile...). */
    ipFail: new RateLimiter(20, 10 * MIN, now),
  };
}

export function setLimits(l: ReturnType<typeof makeLimits>) {
  limits = l;
}
