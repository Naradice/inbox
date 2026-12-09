/**
 * Contract: how records move (L1 list #21 #24 #42–#46 #48).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  answerItem,
  AUTO_RETRY_MAX_ATTEMPTS,
  beginDelivery,
  confirmDeliveredByEvidence,
  decideAfterFailure,
  decodeGrimoireFile,
  decodeGrimoireFileItem,
  failDelivery,
  finishDelivery,
  formatSourceKey,
  heldRecords,
  heldToReleaseAfterClose,
  InboxRecordSchema,
  isRetryDue,
  orphanItem,
  planRegistration,
  recoverInterruptedDelivery,
  releaseHeld,
  retryDelivery,
  scheduleDueRetry,
  sourceKeyHashInput,
  toGrimoireFileItem,
  withdrawItem,
  type InboxRecord,
  type Transition,
} from '../../src/index.js';
import { adapterTarget, ask, decision, LATER, newId, NOW, source, TODAY } from '../fixtures.js';

function ok(result: Transition): InboxRecord {
  if (!result.ok) throw new Error(result.message);
  expect(InboxRecordSchema.safeParse(result.value).success).toBe(true);
  return result.value;
}

const answered = (hold = false) => ok(answerItem(decision(), { optionId: 'a' }, NOW, { hold }));
const delivering = () => ok(beginDelivery(answered(), NOW));
const at = (seconds: number) => new Date(Date.parse(NOW) + seconds * 1000).toISOString();

describe('#21 open → answered', () => {
  it('records the answer and a pending delivery, held when asked', () => {
    const record = answered(true);
    expect(record.item.status).toBe('answered');
    expect(record.delivery).toMatchObject({ state: 'pending', held: true, attemptCount: 0 });
  });
  it('makes no delivery when the item has no target', () => {
    const none = ask({}, { deliverTo: { mode: 'none', adapter: null, target: null, idempotencyGuarantee: 'none' } });
    expect(ok(answerItem(none, { text: 'x' }, NOW, { hold: true })).delivery).toBeNull();
  });
  it('refuses an item that is not open', () => {
    expect(answerItem(answered(), { optionId: 'b' }, LATER, { hold: false })).toMatchObject({ ok: false, reason: 'not-open' });
  });
  it('a task is done with an empty answer', () => {
    const record = ok(answerItem(ask({ kind: 'task' }), {}, NOW, { hold: false }));
    expect(record.answer).toMatchObject({ optionId: null, text: null });
  });
});

describe('#24 the thread is gone', () => {
  it('an answered item stays answered; its delivery is skipped', () => {
    const record = ok(orphanItem(answered(), LATER));
    expect(record.item.status).toBe('answered');
    expect(record.delivery?.state).toBe('skipped');
    expect(record.answer?.optionId).toBe('a');
  });
  it('an open item becomes orphaned', () => {
    expect(ok(orphanItem(decision(), LATER)).item).toMatchObject({ status: 'orphaned', statusReason: 'target_missing' });
  });
  it('a delivered item is left as it is', () => {
    const done = ok(finishDelivery(delivering(), LATER));
    expect(ok(orphanItem(done, LATER))).toBe(done);
  });
  it('withdrawal by the source needs no delivery; by a person it does', () => {
    expect(ok(withdrawItem(decision(), 'source', LATER, { hold: false })).delivery).toBeNull();
    expect(ok(withdrawItem(decision(), 'person', LATER, { hold: true })).delivery).toMatchObject({ triggerKind: 'person_dismiss', held: true });
  });
});

describe('#42 an attempt begins only from pending', () => {
  it('begins and clears held', () => {
    const record = ok(beginDelivery(answered(true), LATER));
    expect(record.delivery).toMatchObject({ state: 'delivering', held: false, attemptCount: 1, lastAttemptAt: LATER });
  });
  it('a failed delivery goes back to pending first', () => {
    const failed = ok(failDelivery(delivering(), { errorCode: 'transport_error' }, LATER));
    expect(beginDelivery(failed, LATER)).toMatchObject({ ok: false, reason: 'not-deliverable' });
    expect(ok(beginDelivery(ok(retryDelivery(failed, LATER)), LATER)).delivery?.attemptCount).toBe(2);
  });
});

describe('#43 delivered', () => {
  it('reported delivered only from delivering', () => {
    expect(finishDelivery(answered(), LATER)).toMatchObject({ ok: false });
    expect(ok(finishDelivery(delivering(), LATER)).delivery).toMatchObject({ state: 'delivered', deliveredAt: LATER });
  });
  it('evidence at the target settles pending, delivering or failed', () => {
    const failed = ok(failDelivery(delivering(), { errorCode: 'unreadable' }, LATER));
    for (const record of [answered(true), delivering(), failed]) {
      expect(ok(confirmDeliveredByEvidence(record, LATER)).delivery).toMatchObject({ state: 'delivered', waitsForPerson: false, held: false });
    }
  });
});

describe('#44 retry after a failure', () => {
  it('backs off 10s, 30s, 2m, 10m, then waits for a person at the 5th attempt', () => {
    expect([1, 2, 3, 4].map(n => decideAfterFailure('auto', n, 'transport_error', NOW).nextRetryAt))
      .toEqual([at(10), at(30), at(120), at(600)]);
    expect(decideAfterFailure('auto', AUTO_RETRY_MAX_ATTEMPTS, 'transport_error', NOW)).toEqual({ waitsForPerson: true, nextRetryAt: null });
  });
  it('an attempt count off the table never picks a missing step', () => {
    expect(decideAfterFailure('auto', 2.5, 'transport_error', NOW).nextRetryAt).toBe(at(30));
    expect(decideAfterFailure('auto', 0, 'transport_error', NOW).nextRetryAt).toBe(at(10));
    expect(decideAfterFailure('auto', -3, 'transport_error', NOW).nextRetryAt).toBe(at(10));
    expect(decideAfterFailure('auto', Number.NaN, 'transport_error', NOW)).toEqual({ waitsForPerson: true, nextRetryAt: null });
  });
  it('a code that needs a person, or manual_only, waits for a person', () => {
    for (const code of ['unreadable', 'provider_disabled', 'session_waiting_input', 'auth_error', 'non_retryable']) {
      expect(decideAfterFailure('auto', 1, code, NOW).waitsForPerson, code).toBe(true);
    }
    expect(decideAfterFailure('manual_only', 1, 'transport_error', NOW).waitsForPerson).toBe(true);
  });
  it('a due auto retry goes back to pending', () => {
    const failed = ok(failDelivery(delivering(), { errorCode: 'transport_error' }, NOW));
    expect(isRetryDue(failed, at(9))).toBe(false);
    expect(isRetryDue(failed, at(10))).toBe(true);
    expect(ok(scheduleDueRetry(failed, at(10))).delivery?.state).toBe('pending');
  });
  it('a failed delivery written to a Grimoire file and read back keeps its retry plan', () => {
    const reread = (record: InboxRecord): InboxRecord => {
      const read = decodeGrimoireFileItem(toGrimoireFileItem(record));
      if (!read.ok) throw new Error(read.message);
      return read.value;
    };
    // Attempt 1 failed with a code that is tried again: due 10s after the attempt.
    const failed = ok(failDelivery(delivering(), { errorCode: 'transport_error' }, NOW));
    expect(reread(failed).delivery).toMatchObject({ state: 'failed', waitsForPerson: false, nextRetryAt: failed.delivery?.nextRetryAt });
    expect(isRetryDue(reread(failed), at(10))).toBe(true);
    // The last allowed attempt failed: waits for a person after the round trip too.
    let record = answered();
    for (let n = 1; n <= AUTO_RETRY_MAX_ATTEMPTS; n += 1) {
      record = ok(failDelivery(ok(beginDelivery(record, NOW)), { errorCode: 'transport_error' }, NOW));
      if (n < AUTO_RETRY_MAX_ATTEMPTS) record = ok(retryDelivery(record, NOW));
    }
    expect(record.delivery).toMatchObject({ attemptCount: AUTO_RETRY_MAX_ATTEMPTS, waitsForPerson: true });
    expect(reread(record).delivery).toMatchObject({ waitsForPerson: true, nextRetryAt: null });
    // An old attempt is due as soon as the file is read.
    const file = { schemaVersion: 1, recordId: 'x', revision: 3, updatedAt: Date.parse(NOW), payload: toGrimoireFileItem(failed) };
    const loaded = decodeGrimoireFile(file);
    expect(loaded.ok && isRetryDue(loaded.value, LATER)).toBe(true);
  });
});

describe('#45 an attempt cut off', () => {
  it('auto goes back to pending', () => {
    expect(ok(recoverInterruptedDelivery(delivering(), LATER)).delivery?.state).toBe('pending');
  });
  it('manual_only fails and waits for a person', () => {
    const manual = ask({ options: [{ label: 'A' }, { label: 'B' }] }, { deliverTo: { ...adapterTarget, idempotencyGuarantee: 'none' } });
    const running = ok(beginDelivery(ok(answerItem(manual, { optionId: 'a' }, NOW, { hold: false })), NOW));
    expect(ok(recoverInterruptedDelivery(running, LATER)).delivery)
      .toMatchObject({ state: 'failed', waitsForPerson: true, lastErrorCode: 'delivery_interrupted_unknown_outcome' });
  });
});

describe('#46 held answers go together when the thread\'s last open item closes', () => {
  it('waits while another item is open, then releases all, in answer order', () => {
    const first = ok(answerItem(ask({ question: 'one' }), { text: 'x' }, NOW, { hold: true }));
    const stillOpen = ask({ question: 'two' });
    const other = ok(answerItem(ask({ question: 'elsewhere' }, { conversationId: 'conv-2' }), { text: 'y' }, NOW, { hold: true }));
    expect(heldToReleaseAfterClose([first, stillOpen, other], first)).toEqual([]);

    const second = ok(answerItem(stillOpen, { text: 'z' }, LATER, { hold: true }));
    const released = heldToReleaseAfterClose([first, other, second], second);
    expect(released.map(record => record.item.question)).toEqual(['one', 'two']);
    expect(heldRecords([first, other, second], 'conv-2').map(record => record.item.question)).toEqual(['elsewhere']);
  });
  it('Send releases one', () => {
    expect(ok(releaseHeld(answered(true), LATER)).delivery?.held).toBe(false);
    expect(releaseHeld(answered(false), LATER)).toMatchObject({ ok: false });
  });
});

describe('#48 the same question twice', () => {
  const plan = (question: string, existing: InboxRecord[], conversationId = 'conv-1') => planRegistration({
    args: { kind: 'decision', question }, source: source(conversationId), deliverTo: adapterTarget, existing, now: NOW, today: TODAY, newId,
  });
  it('an open one from the same thread is returned (width, case, spaces ignored)', () => {
    const first = ask({ question: 'Ｗhich  ONE?' });
    expect(plan('which one?', [first])).toMatchObject({ kind: 'duplicate', record: first });
    expect(plan('which one?', [first], 'conv-2').kind).toBe('create');
  });
  it('a closed one is asked again', () => {
    expect(plan('Which one?', [answered()]).kind).toBe('create');
  });
  it('limits: 10 open per thread, 50 in all; a duplicate is still returned at the limit', () => {
    const ten = Array.from({ length: 10 }, (_, i) => ask({ question: `q${i}` }));
    expect(plan('new', ten)).toMatchObject({ kind: 'refuse', reason: 'limit-thread' });
    expect(plan('q3', ten).kind).toBe('duplicate');
    const fifty = Array.from({ length: 50 }, (_, i) => ask({ question: 'q' }, { conversationId: `c${i}` }));
    expect(plan('new', fifty)).toMatchObject({ kind: 'refuse', reason: 'limit-total' });
  });
  it('the source key is the one Grimoire derives (sha256, 16 hex)', () => {
    const hex = createHash('sha256').update(sourceKeyHashInput('conv-1', ' Which  One? '), 'utf8').digest('hex');
    const expected = `grimoire:conv-1:${createHash('sha256').update('conv-1\0which one?', 'utf8').digest('hex').slice(0, 16)}`;
    expect(formatSourceKey('conv-1', hex)).toBe(expected);
    expect(formatSourceKey('conv-1', hex, 'ab12cd34')).toBe(`${expected}:ab12cd34`);
  });
});
