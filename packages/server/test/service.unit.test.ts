import { describe, it, expect } from 'vitest';
import { RateLimiter } from '../src/service/rate.js';
import { secureRandom, secureToken } from '../src/domain/random.js';

describe('rate and entropy limits', () => {
  it('rate limiter enforces burst, refill, key cap and expiration', () => {
    let now = 1000;
    const limit = new RateLimiter(1, 2, 1, 3000, () => now);
    expect(limit.allow('a')).toBe(true);
    expect(limit.allow('a')).toBe(true);
    expect(limit.allow('a')).toBe(false);
    expect(limit.allow('b')).toBe(false);
    now += 1000;
    expect(limit.allow('a')).toBe(true);
    expect(limit.allow('a')).toBe(false);
    now += 3000;
    expect(limit.allow('b')).toBe(true);
  });
  it('secure random values have valid shape and bounded index', () => {
    expect(secureToken()).toMatch(/^[a-f0-9]{64}$/);
    expect(secureRandom.id()).toMatch(/^[a-f0-9]{32}$/);
    for (let i = 0; i < 30; i++) {
      const n = secureRandom.int(12);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(12);
    }
  });
});
