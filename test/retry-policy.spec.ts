import {
  BACKOFF_DELAYS_MS,
  MAX_ATTEMPTS,
  computeBackoffDelay,
  hasRetriesLeft,
  isExhausted,
  isFailureStatus,
  nextRetryAt,
} from '../src/common/retry-policy';

describe('retry-policy', () => {
  describe('schedule shape', () => {
    it('follows the documented 5s / 30s / 2m / 10m / 1h backoff', () => {
      expect(BACKOFF_DELAYS_MS).toEqual([
        5_000, 30_000, 120_000, 600_000, 3_600_000,
      ]);
    });

    it('allows MAX_ATTEMPTS = delays + initial attempt', () => {
      expect(MAX_ATTEMPTS).toBe(BACKOFF_DELAYS_MS.length + 1);
      expect(MAX_ATTEMPTS).toBe(6);
    });
  });

  describe('computeBackoffDelay', () => {
    it('returns the increasing delay for each attempt', () => {
      expect(computeBackoffDelay(1)).toBe(5_000);
      expect(computeBackoffDelay(2)).toBe(30_000);
      expect(computeBackoffDelay(3)).toBe(120_000);
      expect(computeBackoffDelay(4)).toBe(600_000);
      expect(computeBackoffDelay(5)).toBe(3_600_000);
    });

    it('clamps to the final delay for attempts beyond the schedule', () => {
      expect(computeBackoffDelay(6)).toBe(3_600_000);
      expect(computeBackoffDelay(99)).toBe(3_600_000);
    });

    it('treats non-positive attempts as the first delay', () => {
      expect(computeBackoffDelay(0)).toBe(5_000);
      expect(computeBackoffDelay(-3)).toBe(5_000);
    });
  });

  describe('isExhausted / hasRetriesLeft', () => {
    it('is not exhausted while attempts remain', () => {
      for (let a = 1; a < MAX_ATTEMPTS; a++) {
        expect(isExhausted(a)).toBe(false);
        expect(hasRetriesLeft(a)).toBe(true);
      }
    });

    it('is exhausted once MAX_ATTEMPTS is reached', () => {
      expect(isExhausted(MAX_ATTEMPTS)).toBe(true);
      expect(isExhausted(MAX_ATTEMPTS + 1)).toBe(true);
      expect(hasRetriesLeft(MAX_ATTEMPTS)).toBe(false);
    });
  });

  describe('nextRetryAt', () => {
    it('schedules the next retry by adding the backoff delay', () => {
      const from = new Date('2026-01-01T00:00:00.000Z');
      const next = nextRetryAt(1, from);
      expect(next).toEqual(new Date('2026-01-01T00:00:05.000Z'));
    });

    it('returns null once the budget is exhausted', () => {
      expect(nextRetryAt(MAX_ATTEMPTS)).toBeNull();
    });
  });

  describe('isFailureStatus', () => {
    it.each([200, 201, 204, 302, 399])('treats %i as success', (code) => {
      expect(isFailureStatus(code)).toBe(false);
    });

    it.each([400, 404, 429, 500, 503])('treats %i as failure', (code) => {
      expect(isFailureStatus(code)).toBe(true);
    });

    it('treats a missing status (timeout / network) as failure', () => {
      expect(isFailureStatus(null)).toBe(true);
      expect(isFailureStatus(undefined)).toBe(true);
    });
  });
});
