import { STORAGE_LIMITS, type ClarificationAuthor, type DeliveryTriggerKind, type WithdrawnBy } from './constants.js';
import { decideAfterFailure, retryPolicyFor } from './retry.js';
import type { InboxAnswer, InboxDelivery, InboxItem, InboxRecord, Refusal, Result } from './types.js';

/**
 * How a record moves. Pure: every function takes the record and the time and
 * returns a new record or a refusal; nothing is stored.
 *
 * Item, answer and delivery are separate state machines. A delivery problem
 * is told by the delivery alone: an answered item stays answered when its
 * thread is gone (Grimoire's rule).
 *
 * Every change bumps `item.revision` and sets `item.updatedAt`.
 */

export type TransitionRefusal = 'not-open' | 'invalid' | 'not-deliverable';
export type Transition = Result<InboxRecord, TransitionRefusal>;

function refuse(reason: TransitionRefusal, message: string): Refusal<TransitionRefusal> {
  return { ok: false, reason, message };
}

function notOpen(item: InboxItem): Refusal<TransitionRefusal> {
  return refuse('not-open', `Inbox item ${item.id} is ${item.status}, no longer open; nothing changed.`);
}

function touch(item: InboxItem, now: string, change: Partial<InboxItem> = {}): InboxItem {
  return { ...item, ...change, revision: item.revision + 1, updatedAt: now };
}

function changed(record: InboxRecord, now: string, change: Partial<InboxRecord> & { item?: InboxItem }): Transition {
  return { ok: true, value: { ...record, ...change, item: touch(change.item ?? record.item, now) } };
}

export interface NewDeliveryOptions {
  /** Keep it until the person sends it (Grimoire's `held`). Wordstation: false. */
  readonly hold: boolean;
  /** Where each delivery has its own id (wordstation). */
  readonly deliveryId?: string | null | undefined;
}

function newDelivery(item: InboxItem, triggerKind: DeliveryTriggerKind, options: NewDeliveryOptions): InboxDelivery | null {
  if (item.deliverTo.mode !== 'adapter') return null;
  return {
    id: options.deliveryId ?? null,
    triggerKind,
    state: 'pending',
    retryPolicy: retryPolicyFor(item.deliverTo),
    held: options.hold,
    waitsForPerson: false,
    attemptCount: 0,
    lastAttemptAt: null,
    nextRetryAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    deliveredAt: null,
  };
}

// ---------------------------------------------------------------- answers

export interface AnswerGiven {
  readonly optionId?: string | null | undefined;
  readonly text?: string | null | undefined;
}

/**
 * The item's rules for an answer:
 * - Text is trimmed; white space alone is no text.
 * - A chosen option must be one of the item's.
 * - A decision needs an option or text; text only when `allowFreeform`
 *   (also next to an option).
 * - A task may be marked done with nothing at all. It takes a written note
 *   whatever `allowFreeform` says (a report, not a choice), and never a
 *   chosen option, even if it has options (Grimoire: a task is not chosen).
 */
export function validateAnswer(item: InboxItem, given: AnswerGiven): Result<{ optionId: string | null; text: string | null }, 'invalid'> {
  const text = typeof given.text === 'string' && given.text.trim() ? given.text.trim() : null;
  const optionId = given.optionId || null;
  if (text !== null && text.length > STORAGE_LIMITS.answerText) {
    return { ok: false, reason: 'invalid', message: `The text is longer than ${STORAGE_LIMITS.answerText} characters.` };
  }
  if (optionId !== null && item.type === 'task') {
    return { ok: false, reason: 'invalid', message: `Inbox item ${item.id} is a task: it is marked done, not chosen.` };
  }
  if (optionId !== null && !item.options.some(option => option.id === optionId)) {
    return { ok: false, reason: 'invalid', message: `Inbox item ${item.id} has no option "${optionId}".` };
  }
  if (item.type === 'decision') {
    if (text !== null && !item.allowFreeform) {
      return { ok: false, reason: 'invalid', message: `Inbox item ${item.id} does not take a written answer.` };
    }
    if (optionId === null && text === null) {
      return { ok: false, reason: 'invalid', message: 'An answer needs a chosen option or written text.' };
    }
  }
  return { ok: true, value: { optionId, text } };
}

export interface AnswerOptions extends NewDeliveryOptions {
  readonly answerId?: string | null | undefined;
}

/** Records the person's answer; it waits for delivery when the item has a target. */
export function answerItem(record: InboxRecord, given: AnswerGiven, now: string, options: AnswerOptions): Transition {
  const { item } = record;
  if (item.status !== 'open') return notOpen(item);
  const checked = validateAnswer(item, given);
  if (!checked.ok) return checked;
  const answer: InboxAnswer = { id: options.answerId ?? null, ...checked.value, answeredAt: now };
  return changed(record, now, {
    item: { ...item, status: 'answered' },
    answer,
    delivery: newDelivery(item, 'answer', options),
  });
}

// ---------------------------------------------------------------- withdraw, orphan, clarify

/**
 * Withdraws an open item. The asker (`source`) or the system needs to hear
 * nothing back. A person who dismisses ("not needed") is answering, in
 * effect, so the dismissal is delivered like an answer: the thread must not
 * wait for ever.
 */
export function withdrawItem(
  record: InboxRecord,
  by: WithdrawnBy,
  now: string,
  options: NewDeliveryOptions & { readonly reason?: string | null | undefined },
): Transition {
  const { item } = record;
  if (item.status !== 'open') return notOpen(item);
  return changed(record, now, {
    item: { ...item, status: 'withdrawn', withdrawnBy: by, withdrawnAt: now, statusReason: options.reason ?? null },
    delivery: by === 'person' ? newDelivery(item, 'person_dismiss', options) : record.delivery,
  });
}

/** Whether an answer or a dismissal is still on its way: pending, delivering or failed. */
export function awaitsDelivery(record: InboxRecord): boolean {
  const state = record.delivery?.state;
  return state === 'pending' || state === 'delivering' || state === 'failed';
}

/**
 * The thread that asked is gone. An open item becomes `orphaned`. An answered
 * or withdrawn item keeps its status — the person did answer — and only its
 * unfinished delivery is skipped. Anything else is left as it is.
 */
export function orphanItem(record: InboxRecord, now: string, reason = 'target_missing'): Transition {
  const { item } = record;
  if (item.status === 'open') {
    return changed(record, now, { item: { ...item, status: 'orphaned', statusReason: reason } });
  }
  if (awaitsDelivery(record)) return skipDelivery(record, now);
  return { ok: true, value: record };
}

/**
 * The person asked the thread about an open item, or the thread explained.
 * Nothing is answered: the item stays open and has no delivery.
 */
export function addClarification(record: InboxRecord, by: ClarificationAuthor, text: string, now: string): Transition {
  const { item } = record;
  if (item.status !== 'open') return notOpen(item);
  const said = text.trim();
  if (!said) return refuse('invalid', 'The text is empty.');
  if (said.length > STORAGE_LIMITS.clarification) {
    return refuse('invalid', `The text is longer than ${STORAGE_LIMITS.clarification} characters.`);
  }
  if (item.clarifications.length >= STORAGE_LIMITS.clarifications) {
    return refuse('invalid', `Inbox item ${item.id} already has ${STORAGE_LIMITS.clarifications} questions and explanations.`);
  }
  return changed(record, now, { item: { ...item, clarifications: [...item.clarifications, { by, text: said, at: now }] } });
}

// ---------------------------------------------------------------- delivery

function noDelivery(record: InboxRecord, expected: string): Refusal<TransitionRefusal> {
  return refuse(
    'not-deliverable',
    `Inbox item ${record.item.id} has no delivery that is ${expected} (${record.delivery?.state ?? 'none'}).`,
  );
}

function withDelivery(record: InboxRecord, now: string, delivery: InboxDelivery): Transition {
  return changed(record, now, { delivery });
}

/** The person pressed *Send*: a held delivery may go. */
export function releaseHeld(record: InboxRecord, now: string): Transition {
  const delivery = record.delivery;
  if (!delivery || delivery.state !== 'pending' || !delivery.held) return noDelivery(record, 'held');
  return withDelivery(record, now, { ...delivery, held: false });
}

/**
 * An attempt starts. Only from `pending`: a failed delivery goes back to
 * pending first (`retryDelivery` or `scheduleDueRetry`). Starting a held
 * delivery is sending it, so `held` is cleared.
 */
export function beginDelivery(record: InboxRecord, now: string): Transition {
  const delivery = record.delivery;
  if (!delivery || delivery.state !== 'pending') return noDelivery(record, 'pending');
  return withDelivery(record, now, {
    ...delivery,
    state: 'delivering',
    held: false,
    attemptCount: delivery.attemptCount + 1,
    lastAttemptAt: now,
    nextRetryAt: null,
  });
}

/** The attempt arrived. Only from `delivering`; already delivered changes nothing. */
export function finishDelivery(record: InboxRecord, now: string): Transition {
  const delivery = record.delivery;
  if (delivery?.state === 'delivered') return { ok: true, value: record };
  if (!delivery || delivery.state !== 'delivering') return noDelivery(record, 'delivering');
  return withDelivery(record, now, {
    ...delivery,
    state: 'delivered',
    waitsForPerson: false,
    nextRetryAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    deliveredAt: now,
  });
}

/**
 * The target itself shows the message arrived (Grimoire reads the
 * conversation's transcript for the item's marker). That settles any
 * unfinished delivery — pending, delivering or failed — as delivered.
 */
export function confirmDeliveredByEvidence(record: InboxRecord, now: string): Transition {
  const delivery = record.delivery;
  if (delivery?.state === 'delivered') return { ok: true, value: record };
  if (!delivery || !awaitsDelivery(record)) return noDelivery(record, 'unfinished');
  return withDelivery(record, now, {
    ...delivery,
    state: 'delivered',
    held: false,
    waitsForPerson: false,
    nextRetryAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    deliveredAt: now,
  });
}

/**
 * The attempt did not arrive. Only from `delivering`. The rules decide
 * whether it is tried again on its own (`retry.ts`).
 */
export function failDelivery(
  record: InboxRecord,
  failure: { readonly errorCode: string; readonly errorMessage?: string | null | undefined },
  now: string,
): Transition {
  const delivery = record.delivery;
  if (!delivery || delivery.state !== 'delivering') return noDelivery(record, 'delivering');
  const decision = decideAfterFailure(delivery.retryPolicy, delivery.attemptCount, failure.errorCode, now);
  return withDelivery(record, now, {
    ...delivery,
    state: 'failed',
    ...decision,
    lastErrorCode: failure.errorCode,
    lastErrorMessage: failure.errorMessage ?? null,
  });
}

/** A person asks to send a failed delivery again: back to pending. */
export function retryDelivery(record: InboxRecord, now: string): Transition {
  const delivery = record.delivery;
  if (!delivery || delivery.state !== 'failed') return noDelivery(record, 'failed');
  return withDelivery(record, now, { ...delivery, state: 'pending', held: false, waitsForPerson: false, nextRetryAt: null });
}

/** Whether a failed `auto` delivery's back-off is over at `now`. */
export function isRetryDue(record: InboxRecord, now: string): boolean {
  const delivery = record.delivery;
  return !!delivery
    && delivery.state === 'failed'
    && delivery.retryPolicy === 'auto'
    && !delivery.waitsForPerson
    && delivery.nextRetryAt !== null
    && Date.parse(delivery.nextRetryAt) <= Date.parse(now);
}

/** Puts a failed `auto` delivery back to pending once its back-off is over. */
export function scheduleDueRetry(record: InboxRecord, now: string): Transition {
  if (!isRetryDue(record, now)) return noDelivery(record, 'due for retry');
  return withDelivery(record, now, { ...record.delivery!, state: 'pending', nextRetryAt: null });
}

/**
 * An attempt was cut off (a restart, a lost lease) and nobody knows whether
 * it arrived. `auto` (the target drops a repeat) goes back to pending;
 * `manual_only` fails and waits for a person.
 */
export function recoverInterruptedDelivery(record: InboxRecord, now: string): Transition {
  const delivery = record.delivery;
  if (!delivery || delivery.state !== 'delivering') return noDelivery(record, 'delivering');
  if (delivery.retryPolicy === 'auto') {
    return withDelivery(record, now, { ...delivery, state: 'pending' });
  }
  return withDelivery(record, now, {
    ...delivery,
    state: 'failed',
    waitsForPerson: true,
    nextRetryAt: null,
    lastErrorCode: 'delivery_interrupted_unknown_outcome',
    lastErrorMessage: null,
  });
}

/** Nothing will be sent (the target is gone). The answer stays on the record. */
export function skipDelivery(record: InboxRecord, now: string): Transition {
  const delivery = record.delivery;
  if (!delivery || !awaitsDelivery(record)) return noDelivery(record, 'unfinished');
  return withDelivery(record, now, {
    ...delivery,
    state: 'skipped',
    held: false,
    waitsForPerson: false,
    nextRetryAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
  });
}

/**
 * Whether nothing more will happen to the record on its own. A failed
 * delivery is something a person must see, so it is not finished.
 */
export function isRecordFinished(record: InboxRecord): boolean {
  const { item, delivery } = record;
  if (item.status === 'open') return false;
  if (item.status === 'orphaned') return true;
  if (!delivery) return true;
  return delivery.state === 'delivered' || delivery.state === 'skipped';
}

/**
 * The key a target uses to drop a repeat of the same delivery: the
 * delivery's own id where it has one (wordstation), else the item's id
 * (Grimoire keeps one delivery per item). The message text is the caller's.
 */
export function deliveryIdempotencyKey(record: InboxRecord): string {
  return record.delivery?.id ?? record.item.id;
}
