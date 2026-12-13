import { backoff, parseRetryAfter } from '../src/index.js';

describe('backoff', () => {
  it('grows exponentially up to the cap', () => {
    expect(backoff(1, 100, 10_000, () => 1)).toBe(100);
    expect(backoff(2, 100, 10_000, () => 1)).toBe(200);
    expect(backoff(4, 100, 10_000, () => 1)).toBe(800);
    expect(backoff(20, 100, 10_000, () => 1)).toBe(10_000);
  });

  it('applies full jitter', () => {
    expect(backoff(3, 100, 10_000, () => 0)).toBe(0);
    expect(backoff(3, 100, 10_000, () => 0.5)).toBe(200);
    for (let i = 0; i < 100; i++) {
      const d = backoff(3, 100, 10_000);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(400);
    }
  });
});

describe('parseRetryAfter', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');

  it('reads seconds', () => {
    expect(parseRetryAfter('3', now)).toBe(3000);
    expect(parseRetryAfter(' 0 ', now)).toBe(0);
  });

  it('reads http dates', () => {
    expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:05 GMT', now)).toBe(5000);
    expect(parseRetryAfter('Wed, 31 Dec 2025 23:59:00 GMT', now)).toBe(0);
  });

  it('ignores missing and invalid values', () => {
    expect(parseRetryAfter(null, now)).toBeUndefined();
    expect(parseRetryAfter('soon', now)).toBeUndefined();
    expect(parseRetryAfter('-5', now)).toBeUndefined();
  });
});
