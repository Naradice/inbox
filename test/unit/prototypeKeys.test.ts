import { describe, expect, it } from 'vitest';

import {
  beginDelivery,
  decodeGrimoireFile,
  errorFromGrimoire,
  errorToGrimoire,
  failDelivery,
  grimoireErrorCode,
  retryDelivery,
  toGrimoireFileItem,
  wordstationToGrimoireFile,
  type GrimoireFileItem,
  type InboxRecord,
} from '../../src/index.js';
import { fullGrimoireItem, LATER, NOW } from '../fixtures.js';

/**
 * Names an object has from its prototype. Text from outside (a file's
 * `lastError`, a wordstation code) that happens to be one of them must stay
 * plain text: never a function or an object picked up from a lookup table.
 */
const PROTOTYPE_NAMES = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__', 'prototype'] as const;

function envelope(lastError: string): unknown {
  return {
    schemaVersion: 1,
    recordId: 'x',
    revision: 1,
    updatedAt: 1_765_000_300_000,
    payload: { ...fullGrimoireItem(), delivery: { state: 'failed', attempts: 1, lastAttemptAt: 1_765_000_200_000, lastError, deliveredAt: 0 } },
  };
}

function decoded(file: unknown): InboxRecord {
  const read = decodeGrimoireFile(file);
  if (!read.ok) throw new Error(read.message);
  return read.value;
}

function rewrap(file: GrimoireFileItem): unknown {
  return { schemaVersion: 1, recordId: 'x', revision: 2, updatedAt: 1_765_000_400_000, payload: file };
}

describe.each(PROTOTYPE_NAMES)('error text %j is plain text, not a table entry', name => {
  it('is no known code, either way', () => {
    expect(grimoireErrorCode(name)).toBeNull();
    expect(errorFromGrimoire(name)).toEqual({ code: 'legacy_text', message: name });
    expect(errorToGrimoire(name, null)).toBe(name);
    expect(errorToGrimoire('legacy_text', name)).toBe(name);
  });

  it('survives decode → write → decode as the same string', () => {
    const first = decoded(envelope(name));
    expect(first.delivery).toMatchObject({ state: 'failed', lastErrorCode: 'legacy_text', lastErrorMessage: name });
    const written = toGrimoireFileItem(first);
    expect(written.delivery?.lastError).toBe(name);
    const second = decoded(rewrap(written));
    expect(second.delivery).toMatchObject({ lastErrorCode: 'legacy_text', lastErrorMessage: name });
    expect(toGrimoireFileItem(second).delivery?.lastError).toBe(name);
  });

  it('survives a retry and a new failure with it as the code', () => {
    const read = decoded(envelope('send-failed'));
    const pending = retryDelivery(read, NOW);
    if (!pending.ok) throw new Error(pending.message);
    const delivering = beginDelivery(pending.value, NOW);
    if (!delivering.ok) throw new Error(delivering.message);
    const failed = failDelivery(delivering.value, { errorCode: name }, LATER);
    if (!failed.ok) throw new Error(failed.message);
    expect(failed.value.delivery?.lastErrorCode).toBe(name);
    const written = toGrimoireFileItem(failed.value);
    expect(written.delivery?.lastError).toBe(name);
    const back = decoded(rewrap(written));
    expect(back.delivery).toMatchObject({ state: 'failed', lastErrorCode: 'legacy_text', lastErrorMessage: name });
    expect(typeof toGrimoireFileItem(back).delivery?.lastError).toBe('string');
  });

  it('comes over from wordstation as a string', () => {
    const file = wordstationToGrimoireFile(
      {
        id: 'itm_01M9DE7B400000000000000000', type: 'task', title: 'T', question: 'Q', detail: null, links: [], options: [],
        allowFreeform: true,
        source: { system: 'grimoire', key: 'k', ref: { conversationId: 'c', providerId: 'p' }, displayName: 'D' },
        deliverTo: { mode: 'adapter', adapter: 'grimoire', target: { conversationId: 'c' }, idempotencyGuarantee: 'guaranteed' },
        status: 'answered', statusReason: null, withdrawnBy: null, revision: 1, dueAt: '2026-12-20', createdAt: NOW, updatedAt: LATER, dangerLevel: 'normal',
      },
      { id: 'ans_1', optionId: null, text: 'ok', createdAt: NOW },
      {
        id: 'dlv_1', triggerKind: 'answer', state: 'failed', retryPolicy: 'auto', waitsForPerson: false, attemptCount: 1,
        nextRetryAt: LATER, lastErrorCode: name, lastErrorMessage: null, lastAttemptAt: NOW, deliveredAt: null, updatedAt: LATER,
      },
    );
    if (!file.ok) throw new Error(file.message);
    expect(file.value.delivery?.lastError).toBe(name);
  });
});
