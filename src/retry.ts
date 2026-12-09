import {
  AUTO_RETRY_BACKOFF_SECONDS,
  AUTO_RETRY_MAX_ATTEMPTS,
  HUMAN_INTERVENTION_ERROR_CODES,
  type RetryPolicy,
} from './constants.js';
import { isoToMs, msToIso } from './ids.js';
import type { DeliveryTarget } from './types.js';

/**
 * When a failed delivery is tried again (wordstation's rules). The rules
 * decide, not the one who delivers: it only reports what happened.
 */

/** A target that cannot promise one arrival per key is only sent again by a person. */
export function retryPolicyFor(deliverTo: DeliveryTarget): RetryPolicy {
  return deliverTo.idempotencyGuarantee === 'guaranteed' ? 'auto' : 'manual_only';
}

export interface FailureDecision {
  readonly waitsForPerson: boolean;
  /** ISO time of the next automatic attempt; `null` when none is made. */
  readonly nextRetryAt: string | null;
}

/**
 * Seconds before the next automatic attempt after attempt number
 * `attemptCount`. An attempt count off the table (not a whole number, below 1,
 * past the end) takes the nearest step, never a missing one.
 */
export function autoRetryDelaySeconds(attemptCount: number): number {
  const last = AUTO_RETRY_BACKOFF_SECONDS.length - 1;
  const step = Number.isFinite(attemptCount) ? Math.floor(attemptCount) - 1 : last;
  const index = Math.min(Math.max(step, 0), last);
  return AUTO_RETRY_BACKOFF_SECONDS[index] ?? AUTO_RETRY_BACKOFF_SECONDS[last] ?? 0;
}

/**
 * The epoch ms of the next automatic attempt, or `null` when a person is
 * waited for. Does not throw: the result may be no date (check before
 * `msToIso`).
 */
export function nextAutoRetryMs(
  retryPolicy: RetryPolicy,
  attemptCount: number,
  errorCode: string | null,
  nowMs: number,
): number | null {
  if (retryPolicy === 'manual_only') return null;
  if (errorCode !== null && HUMAN_INTERVENTION_ERROR_CODES.has(errorCode)) return null;
  // `!(a < max)` also stops on NaN.
  if (!(attemptCount < AUTO_RETRY_MAX_ATTEMPTS)) return null;
  return nowMs + autoRetryDelaySeconds(attemptCount) * 1000;
}

/**
 * After attempt number `attemptCount` failed with `errorCode`:
 * `manual_only`, a code that needs a person, or the last allowed attempt →
 * wait for a person; otherwise back off 10s → 30s → 2m → 10m.
 *
 * @throws {RangeError} when `now` is not a time (`Date.parse` gives `NaN`), or
 * the next attempt would fall past the last date, and an automatic retry is
 * due (the next time is no date). Check `now` first, or use `nextAutoRetryMs`,
 * which does not throw.
 */
export function decideAfterFailure(
  retryPolicy: RetryPolicy,
  attemptCount: number,
  errorCode: string | null,
  now: string,
): FailureDecision {
  const next = nextAutoRetryMs(retryPolicy, attemptCount, errorCode, isoToMs(now));
  if (next === null) return { waitsForPerson: true, nextRetryAt: null };
  return { waitsForPerson: false, nextRetryAt: msToIso(next) };
}
