export class RateLimiter {
  private readonly entries = new Map<string, { tokens: number; seen: number }>();
  constructor(
    private readonly ratePerSecond: number,
    private readonly burst: number,
    private readonly cap = 256,
    private readonly ttlMs = 60000,
    private readonly clock = Date.now,
  ) {}
  allow(key: string): boolean {
    const now = this.clock();
    for (const [k, v] of this.entries) {
      if (now - v.seen >= this.ttlMs) this.entries.delete(k);
    }
    let e = this.entries.get(key);
    if (!e) {
      if (this.entries.size >= this.cap) return false;
      e = { tokens: this.burst, seen: now };
      this.entries.set(key, e);
    }
    const elapsed = Math.max(0, now - e.seen);
    e.tokens = Math.min(this.burst, e.tokens + (elapsed * this.ratePerSecond) / 1000);
    e.seen = now;
    if (e.tokens < 1) return false;
    e.tokens -= 1;
    return true;
  }
}
