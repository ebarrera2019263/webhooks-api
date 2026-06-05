/**
 * Centralized retry policy for webhook deliveries.
 *
 * The delays describe the wait *before each retry* after a failed attempt:
 *   attempt 1 fails -> wait 5s   -> attempt 2
 *   attempt 2 fails -> wait 30s  -> attempt 3
 *   attempt 3 fails -> wait 2m   -> attempt 4
 *   attempt 4 fails -> wait 10m  -> attempt 5
 *   attempt 5 fails -> wait 1h   -> attempt 6
 *   attempt 6 fails -> DEAD (no more retries)
 *
 * Kept as a pure, dependency-free module so the backoff logic is trivially
 * unit-testable in isolation from NestJS, Prisma and BullMQ.
 */

export const BACKOFF_DELAYS_MS: readonly number[] = [
  5_000, // 5 seconds
  30_000, // 30 seconds
  120_000, // 2 minutes
  600_000, // 10 minutes
  3_600_000, // 1 hour
];

/** Total number of attempts (initial attempt + one retry per backoff delay). */
export const MAX_ATTEMPTS = BACKOFF_DELAYS_MS.length + 1;

/**
 * Delay (ms) to wait before the retry that follows the given attempt number.
 *
 * @param attemptsMade How many attempts have completed (1-based).
 * @returns Delay in ms before the next attempt. The final delay is reused
 *          (clamped) for any attempt beyond the configured schedule.
 */
export function computeBackoffDelay(attemptsMade: number): number {
  if (attemptsMade < 1) {
    return BACKOFF_DELAYS_MS[0];
  }
  const index = Math.min(attemptsMade - 1, BACKOFF_DELAYS_MS.length - 1);
  return BACKOFF_DELAYS_MS[index];
}

/** Whether a delivery has exhausted its retry budget and should be marked DEAD. */
export function isExhausted(attemptsMade: number): boolean {
  return attemptsMade >= MAX_ATTEMPTS;
}

/** True when there is at least one retry remaining after `attemptsMade`. */
export function hasRetriesLeft(attemptsMade: number): boolean {
  return !isExhausted(attemptsMade);
}

/**
 * Timestamp of the next retry, or null when the budget is exhausted.
 *
 * @param attemptsMade How many attempts have completed (1-based).
 * @param from Reference time (defaults to now).
 */
export function nextRetryAt(
  attemptsMade: number,
  from: Date = new Date(),
): Date | null {
  if (isExhausted(attemptsMade)) {
    return null;
  }
  return new Date(from.getTime() + computeBackoffDelay(attemptsMade));
}

/**
 * An outbound delivery is considered failed when the receiver responds with a
 * status >= 400, or when no response was received at all (timeout / network).
 */
export function isFailureStatus(status: number | null | undefined): boolean {
  if (status === null || status === undefined) {
    return true;
  }
  return status >= 400;
}
