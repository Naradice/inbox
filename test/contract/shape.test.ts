/**
 * Contract: the common shape (L1 list #4 #5 #6 #8 #10 #11 #15 #16 #47).
 * Each `describe` names the row of the L1 list it fixes.
 */
import { describe, expect, it } from 'vitest';

import {
  answerItem,
  CreateItemInputSchema,
  createPrefixedId,
  createUlid,
  decodeGrimoireFile,
  decodeGrimoireFileItem,
  deliveryIdempotencyKey,
  fromWordstation,
  InboxRecordSchema,
  isIsoUtc,
  isUlid,
  linkToVaultPath,
  toGrimoireFileItem,
  vaultPathToLink,
  withdrawItem,
} from '../../src/index.js';
import { ask, bytes, decision, fullGrimoireItem, grimoireRecord, LATER, NOW } from '../fixtures.js';

describe('#4 id: new ids are ULIDs; Grimoire ids are kept', () => {
  it('makes a ULID from the time and the bytes given', () => {
    const id = createUlid(Date.parse(NOW), () => new Uint8Array(10));
    expect(isUlid(id)).toBe(true);
    expect(id).toBe('01M9DE7B400000000000000000');
    expect(createPrefixedId('itm', 0, bytes)).toMatch(/^itm_0{10}[0-9A-HJKMNP-TV-Z]{16}$/);
  });
  it('sorts by time', () => {
    expect(createUlid(1, bytes) < createUlid(2, bytes)).toBe(true);
  });
  it('keeps a Grimoire UUID as the id', () => {
    expect(grimoireRecord().item.id).toBe(fullGrimoireItem().id);
  });
});

describe('#5 time: ISO 8601 UTC strings; Grimoire milliseconds converted both ways', () => {
  it('stores ISO', () => {
    const record = ask();
    expect(isIsoUtc(record.item.createdAt)).toBe(true);
    expect(InboxRecordSchema.safeParse(record).success).toBe(true);
  });
  it('converts Grimoire ms to ISO and back', () => {
    const record = grimoireRecord();
    expect(record.item.createdAt).toBe(new Date(fullGrimoireItem().createdAt).toISOString());
    expect(toGrimoireFileItem(record).createdAt).toBe(fullGrimoireItem().createdAt);
  });
  it('reads Grimoire 0 ("never") as null', () => {
    expect(grimoireRecord().delivery?.deliveredAt).toBeNull();
  });
});

describe('#6 option ids: ask_human assigns a, b, …; a writer may give its own, unique', () => {
  it('assigns letters', () => {
    expect(decision().item.options.map(option => option.id)).toEqual(['a', 'b']);
  });
  it('takes sender ids at the storage layer and refuses duplicates', () => {
    const base = { type: 'decision', question: 'q', source: ask().item.source, deliverTo: ask().item.deliverTo } as const;
    const option = (id: string) => ({ id, label: id, description: null, style: null });
    expect(CreateItemInputSchema.safeParse({ ...base, options: [option('yes'), option('no')] }).success).toBe(true);
    expect(CreateItemInputSchema.safeParse({ ...base, options: [option('x'), option('x')] }).success).toBe(false);
    expect(CreateItemInputSchema.safeParse({ ...base, options: [option('x'.repeat(101))] }).success).toBe(false);
  });
});

describe('#8 links: structured links; Grimoire vault paths map to obsidian-note links', () => {
  it('maps a path with a heading and back', () => {
    const link = vaultPathToLink('Dev/plan.md#Risks', 'notebooks');
    expect(link).toEqual({
      kind: 'obsidian-note',
      label: 'plan.md#Risks',
      href: 'obsidian://open?vault=notebooks&file=Dev%2Fplan.md&heading=Risks',
      vault: 'notebooks',
      file: 'Dev/plan.md',
      heading: 'Risks',
    });
    expect(linkToVaultPath(link)).toBe('Dev/plan.md#Risks');
  });
  it('gives a URL link its href when written as a path', () => {
    expect(linkToVaultPath({ kind: 'url', label: 'x', href: 'https://example.org', vault: null, file: null, heading: null }))
      .toBe('https://example.org');
  });
});

describe('#10 source and deliverTo: Grimoire origin splits into both and comes back', () => {
  it('splits', () => {
    const { item } = grimoireRecord();
    expect(item.source).toEqual({
      system: 'grimoire',
      key: `grimoire-file:${fullGrimoireItem().id}`,
      ref: { conversationId: 'conv-1', providerId: 'claude', projectId: 'proj-1', roleNotePath: 'Development/roles/PM.md' },
      displayName: 'Planning thread',
      parentRef: 'conv-parent',
    });
    expect(item.deliverTo).toEqual({
      mode: 'adapter',
      adapter: 'grimoire',
      target: { conversationId: 'conv-1', providerId: 'claude', projectId: 'proj-1', roleNotePath: 'Development/roles/PM.md' },
      idempotencyGuarantee: 'guaranteed',
    });
  });
  it('joins back', () => {
    expect(toGrimoireFileItem(grimoireRecord()).origin).toEqual(fullGrimoireItem().origin);
  });
});

describe('#11 revision: on the item, +1 on every change; Grimoire takes it from the envelope', () => {
  it('bumps', () => {
    const record = decision();
    expect(record.item.revision).toBe(1);
    const answered = answerItem(record, { optionId: 'a' }, LATER, { hold: false });
    expect(answered.ok && answered.value.item.revision).toBe(2);
    expect(answered.ok && answered.value.item.updatedAt).toBe(LATER);
  });
  it('reads the envelope', () => {
    const read = decodeGrimoireFile({ schemaVersion: 1, recordId: 'x', revision: 7, updatedAt: 1_765_000_300_000, payload: fullGrimoireItem() });
    expect(read.ok && read.value.item.revision).toBe(7);
    expect(read.ok && read.value.item.updatedAt).toBe(new Date(1_765_000_300_000).toISOString());
  });
  it('refuses a newer envelope as future, a broken one as corrupt', () => {
    expect(decodeGrimoireFile({ schemaVersion: 2, recordId: 'x', revision: 1, updatedAt: 0, payload: {} })).toMatchObject({ ok: false, reason: 'future' });
    expect(decodeGrimoireFile({ schemaVersion: 1, recordId: 'x', revision: 1, updatedAt: 0, payload: { id: 1 } })).toMatchObject({ ok: false, reason: 'corrupt' });
    // A number that is no date is corrupt, not a throw.
    const envelope = { schemaVersion: 1, recordId: 'x', revision: 1, updatedAt: 1_765_000_300_000 };
    expect(decodeGrimoireFile({ ...envelope, payload: { ...fullGrimoireItem(), createdAt: 1e20 } })).toMatchObject({ ok: false, reason: 'corrupt' });
    expect(decodeGrimoireFile({ ...envelope, updatedAt: 1e20, payload: fullGrimoireItem() })).toMatchObject({ ok: false, reason: 'corrupt' });
    const badAttempt = { ...fullGrimoireItem(), delivery: { state: 'failed', attempts: 1, lastAttemptAt: -1e20, deliveredAt: 0 } };
    expect(decodeGrimoireFile({ ...envelope, payload: badAttempt })).toMatchObject({ ok: false, reason: 'corrupt' });
  });
  it('never throws on a failed delivery: odd attempts or a retry time past the last date are corrupt', () => {
    const envelope = { schemaVersion: 1, recordId: 'x', revision: 1, updatedAt: 1_765_000_300_000 };
    const failedWith = (delivery: Record<string, unknown>): unknown => ({
      ...envelope,
      payload: { ...fullGrimoireItem(), delivery: { state: 'failed', attempts: 1, lastAttemptAt: 1_765_000_200_000, lastError: 'send-failed', deliveredAt: 0, ...delivery } },
    });
    for (const attempts of [2.5, -1, Infinity, -Infinity, Number.NaN]) {
      expect(decodeGrimoireFile(failedWith({ attempts }))).toMatchObject({ ok: false, reason: 'corrupt' });
    }
    // The last attempt is a date, but 10s later is not.
    expect(decodeGrimoireFile(failedWith({ lastAttemptAt: 8.64e15 }))).toMatchObject({ ok: false, reason: 'corrupt' });
    // Read without a retry plan, the same time is fine.
    expect(decodeGrimoireFile(failedWith({ lastAttemptAt: 8.64e15, lastError: 'unreadable' })).ok).toBe(true);
    expect(decodeGrimoireFile(failedWith({ attempts: 0 })).ok).toBe(true);
  });
  it('a failed delivery read back waits for a person after 5 attempts or when the provider is off', () => {
    const envelope = { schemaVersion: 1, recordId: 'x', revision: 1, updatedAt: 1_765_000_300_000 };
    const failedWith = (delivery: Record<string, unknown>): unknown => ({
      ...envelope,
      payload: { ...fullGrimoireItem(), delivery: { state: 'failed', attempts: 1, lastAttemptAt: 1_765_000_200_000, lastError: 'send-failed', deliveredAt: 0, ...delivery } },
    });
    expect(decodeGrimoireFile(failedWith({ attempts: 5 }))).toMatchObject({ ok: true, value: { delivery: { waitsForPerson: true, nextRetryAt: null } } });
    expect(decodeGrimoireFile(failedWith({ attempts: 7 }))).toMatchObject({ ok: true, value: { delivery: { waitsForPerson: true, nextRetryAt: null } } });
    expect(decodeGrimoireFile(failedWith({ lastError: 'provider-off' }))).toMatchObject({ ok: true, value: { delivery: { waitsForPerson: true, nextRetryAt: null } } });
    expect(decodeGrimoireFile(failedWith({ attempts: 4 }))).toMatchObject({ ok: true, value: { delivery: { waitsForPerson: false } } });
  });
  it('an unexpected throw while reading is corrupt (the last net)', () => {
    const hostile = { ...fullGrimoireItem() } as Record<string, unknown>;
    Object.defineProperty(hostile, 'title', { enumerable: true, get: () => { throw new Error('boom'); } });
    expect(decodeGrimoireFileItem(hostile)).toMatchObject({ ok: false, reason: 'corrupt' });
    const envelope = { schemaVersion: 1, recordId: 'x', revision: 1, payload: fullGrimoireItem() } as Record<string, unknown>;
    Object.defineProperty(envelope, 'updatedAt', { enumerable: true, get: () => { throw new Error('boom'); } });
    expect(decodeGrimoireFile(envelope)).toMatchObject({ ok: false, reason: 'corrupt' });
    expect(decodeGrimoireFile(Object.defineProperty({}, 'schemaVersion', { enumerable: true, get: () => { throw new Error('boom'); } }))).toMatchObject({ ok: false, reason: 'corrupt' });
  });
});

describe('#15 answer: the record holds the latest answer; an id where the store has one', () => {
  it('Grimoire: one answer, no id', () => {
    expect(grimoireRecord().answer).toEqual({ id: null, optionId: 'a', text: 'go', answeredAt: new Date(1_765_000_100_000).toISOString() });
  });
  it('wordstation: the latest answer with its id', () => {
    const read = fromWordstation(
      {
        id: 'itm_1', type: 'decision', title: 't', question: 'q', detail: null, links: [], options: [{ id: 'a', label: 'A' }],
        allowFreeform: true, source: { system: 'grimoire', key: 'k', ref: {}, displayName: 'T' },
        deliverTo: { mode: 'none', idempotencyGuarantee: 'none' }, status: 'answered', statusReason: null, withdrawnBy: null,
        revision: 3, dueAt: null, createdAt: NOW, updatedAt: LATER,
      },
      { id: 'ans_1', optionId: 'a', text: null, createdAt: LATER },
      null,
    );
    expect(read.ok && read.value.answer).toEqual({ id: 'ans_1', optionId: 'a', text: null, answeredAt: LATER });
  });
});

describe('#16 delivery: one per record, with what triggered it and its retry policy', () => {
  it('an answer makes an answer delivery, auto when the target drops repeats', () => {
    const result = answerItem(decision(), { optionId: 'a' }, LATER, { hold: false, deliveryId: 'dlv_1' });
    expect(result.ok && result.value.delivery).toMatchObject({ id: 'dlv_1', triggerKind: 'answer', state: 'pending', retryPolicy: 'auto' });
  });
  it('a person dismissing makes a person_dismiss delivery; manual_only without a guarantee', () => {
    const record = ask({}, { deliverTo: { mode: 'adapter', adapter: 'x', target: null, idempotencyGuarantee: 'best-effort' } });
    const result = withdrawItem(record, 'person', LATER, { hold: false });
    expect(result.ok && result.value.delivery).toMatchObject({ triggerKind: 'person_dismiss', retryPolicy: 'manual_only' });
  });
});

describe('#47 delivery key: the delivery id where there is one, else the item id', () => {
  it('chooses', () => {
    const plain = answerItem(decision(), { optionId: 'a' }, LATER, { hold: false });
    const withId = answerItem(decision(), { optionId: 'a' }, LATER, { hold: false, deliveryId: 'dlv_9' });
    expect(plain.ok && deliveryIdempotencyKey(plain.value)).toBe(plain.ok && plain.value.item.id);
    expect(withId.ok && deliveryIdempotencyKey(withId.value)).toBe('dlv_9');
  });
});
