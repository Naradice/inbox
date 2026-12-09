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
 * After attempt number `attemptCount` failed with `errorCode`:
 * `manual_only`, a code that needs a person, or the last allowed attempt →
 * wait for a person; otherwise back off 10s → 30s → 2m → 10m.
 */
export function decideAfterFailure(
  retryPolicy: RetryPolicy,
  attemptCount: number,
  errorCode: string | null,
  now: string,
): FailureDecision {
  if (retryPolicy === 'manual_only') return { waitsForPerson: true, nextRetryAt: null };
  if ((errorCode !== null && HUMAN_INTERVENTION_ERROR_CODES.has(errorCode)) || attemptCount >= AUTO_RETRY_MAX_ATTEMPTS) {
    return { waitsForPerson: true, nextRetryAt: null };
  }
  const index = Math.min(Math.max(attemptCount - 1, 0), AUTO_RETRY_BACKOFF_SECONDS.length - 1);
  const delaySeconds = AUTO_RETRY_BACKOFF_SECONDS[index]!;
  return { waitsForPerson: false, nextRetryAt: msToIso(isoToMs(now) + delaySeconds * 1000) };
}
