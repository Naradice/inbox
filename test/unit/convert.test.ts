import { describe, expect, it } from 'vitest';

import {
  addClarification,
  decodeGrimoireFileItem,
  errorFromGrimoire,
  errorToGrimoire,
  fromWordstation,
  grimoireFileToWordstationCreate,
  InboxRecordSchema,
  toGrimoireFileItem,
  toWordstationCreateItem,
  wordstationToGrimoireFile,
  type GrimoireFileItem,
  type WordstationItemWire,
} from '../../src/index.js';
import { ask, fullGrimoireItem, grimoireRecord, LATER, NOW } from '../fixtures.js';

describe('Grimoire file ↔ common', () => {
  it('round-trips a file item with every field', () => {
    const file = fullGrimoireItem();
    const record = grimoireRecord(file);
    expect(InboxRecordSchema.safeParse(record).success).toBe(true);
    expect(toGrimoireFileItem(record)).toEqual(file);
  });

  it('round-trips a minimal open item and a held withdrawal', () => {
    const minimal: GrimoireFileItem = {
      id: 'id-1', kind: 'task', status: 'open', title: 't', question: 'q', allowFreeform: false, createdAt: 1000,
      origin: { conversationId: 'c', providerId: 'p', threadTitle: 'T' },
    };
    expect(toGrimoireFileItem(grimoireRecord(minimal))).toEqual(minimal);
    const dismissed: GrimoireFileItem = {
      ...minimal, status: 'withdrawn', withdrawn: { at: 2000, by: 'person' },
      delivery: { state: 'pending', attempts: 0, lastAttemptAt: 0, deliveredAt: 0, held: true },
    };
    const record = grimoireRecord(dismissed);
    expect(record.delivery).toMatchObject({ triggerKind: 'person_dismiss', held: true });
    expect(record.item.withdrawnBy).toBe('person');
    expect(toGrimoireFileItem(record)).toEqual(dismissed);
  });

  it('reads tolerantly: unknown fields dropped, recommended/held only when true', () => {
    const file = {
      ...fullGrimoireItem(),
      futureField: 1,
      options: [{ id: 'a', label: 'A', recommended: 'yes' }, { id: 'b', label: 'B' }],
      delivery: { state: 'pending', attempts: 0, lastAttemptAt: 0, deliveredAt: 0, held: 1 },
    };
    const read = decodeGrimoireFileItem(file);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.value.item.options[0]?.style).toBeNull();
    expect(read.value.delivery?.held).toBe(false);
    expect(Object.keys(toGrimoireFileItem(read.value))).not.toContain('futureField');
  });

  it('refuses a payload that does not decode', () => {
    expect(decodeGrimoireFileItem({ ...fullGrimoireItem(), kind: 'approval' })).toMatchObject({ ok: false, reason: 'corrupt' });
  });

  it('error codes: every Grimoire code round-trips; old sentences read as codes; unknown text is kept', () => {
    for (const code of ['closed', 'not-taken', 'no-tab', 'not-bound', 'no-input', 'provider-off', 'send-failed', 'unreadable', 'interrupted']) {
      const common = errorFromGrimoire(code);
      expect(common.code).not.toBeNull();
      expect(common.code).not.toContain('-');
      expect(errorToGrimoire(common.code, common.message)).toBe(code);
    }
    expect(errorFromGrimoire('The tab was closed before the answer went in.').code).toBe('target_closed');
    expect(errorFromGrimoire('Claude is turned off in settings.').code).toBe('provider_disabled');
    const odd = errorFromGrimoire('Something else happened');
    expect(odd).toEqual({ code: 'legacy_text', message: 'Something else happened' });
    expect(errorToGrimoire(odd.code, odd.message)).toBe('Something else happened');
    expect(errorToGrimoire('auth_error', null)).toBe('auth_error');
  });

  it('a failed Grimoire delivery with unreadable waits for a person', () => {
    expect(grimoireRecord().delivery).toMatchObject({ state: 'failed', waitsForPerson: true, lastErrorCode: 'unreadable' });
  });

  it('keeps a clarification added in the common shape', () => {
    const open = grimoireRecord({ ...fullGrimoireItem(), status: 'open', answer: undefined, delivery: undefined } as unknown as GrimoireFileItem);
    const result = addClarification(open, 'person', 'And B?', LATER);
    expect(result.ok && toGrimoireFileItem(result.value).clarifications?.at(-1)).toEqual({ by: 'person', text: 'And B?', at: Date.parse(LATER) });
  });
});

const wsItem = (over: Partial<WordstationItemWire> = {}): WordstationItemWire => ({
  id: 'itm_01M9DE7B400000000000000000',
  type: 'decision',
  title: 'Pick',
  question: 'Which?',
  detail: null,
  links: [{ kind: 'url', label: 'spec', href: 'https://example.org/spec' }],
  options: [{ id: 'yes', label: 'Yes', style: 'primary' }, { id: 'no', label: 'No', description: 'not now' }],
  allowFreeform: true,
  source: { system: 'study-manager', key: 'sm:1', ref: { conversationId: 'conv-9' }, displayName: 'SM', parentRef: 'p' },
  deliverTo: { mode: 'adapter', adapter: 'grimoire', target: { conversationId: 'conv-9' }, idempotencyGuarantee: 'guaranteed' },
  status: 'answered',
  statusReason: null,
  withdrawnBy: null,
  revision: 4,
  dueAt: '2026-12-20',
  createdAt: NOW,
  updatedAt: LATER,
  dangerLevel: 'normal',
  ...over,
});

describe('wordstation ↔ common', () => {
  it('reads an item with its latest answer and delivery', () => {
    const read = fromWordstation(wsItem(), { id: 'ans_1', optionId: 'yes', text: null, createdAt: LATER }, {
      id: 'dlv_1', triggerKind: 'answer', state: 'failed', retryPolicy: 'auto', waitsForPerson: false, attemptCount: 1,
      nextRetryAt: LATER, lastErrorCode: 'transport_error', lastErrorMessage: 'ECONNRESET', lastAttemptAt: NOW, deliveredAt: null, updatedAt: LATER,
    });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(InboxRecordSchema.safeParse(read.value).success).toBe(true);
    expect(read.value.item.links[0]).toEqual({ kind: 'url', label: 'spec', href: 'https://example.org/spec', vault: null, file: null, heading: null });
    expect(read.value.delivery).toMatchObject({ id: 'dlv_1', nextRetryAt: LATER, lastErrorMessage: 'ECONNRESET', held: false });
  });

  it('refuses what the shared rules do not cover', () => {
    expect(fromWordstation(wsItem({ type: 'approval' }), null, null)).toMatchObject({ ok: false, reason: 'unsupported' });
    expect(fromWordstation(wsItem({ status: 'stale' }), null, null)).toMatchObject({ ok: false, reason: 'unsupported' });
    expect(fromWordstation(wsItem({ dangerLevel: 'high' }), null, null)).toMatchObject({ ok: false, reason: 'unsupported' });
  });

  it('writes a registration body without nulls, and reads it back the same', () => {
    const read = fromWordstation(wsItem({ status: 'open' }), null, null);
    if (!read.ok) throw new Error(read.message);
    const body = toWordstationCreateItem(read.value);
    expect(body).toEqual({
      type: 'decision', title: 'Pick', question: 'Which?',
      links: [{ kind: 'url', label: 'spec', href: 'https://example.org/spec' }],
      options: [{ id: 'yes', label: 'Yes', style: 'primary' }, { id: 'no', label: 'No', description: 'not now' }],
      allowFreeform: true,
      source: { system: 'study-manager', key: 'sm:1', ref: { conversationId: 'conv-9' }, displayName: 'SM', parentRef: 'p' },
      deliverTo: { mode: 'adapter', adapter: 'grimoire', target: { conversationId: 'conv-9' }, idempotencyGuarantee: 'guaranteed' },
      dueAt: '2026-12-20',
    });
    expect(JSON.stringify(body)).not.toContain('null');
  });

  it('withdrawn by source reads back as Grimoire "thread"', () => {
    const file = wordstationToGrimoireFile(wsItem({ status: 'withdrawn', withdrawnBy: 'source', updatedAt: LATER }), null, null);
    expect(file.ok && file.value.withdrawn).toEqual({ at: Date.parse(LATER), by: 'thread' });
  });
});

describe('Grimoire → wordstation, as Grimoire sends it today', () => {
  it('matches the body buildWordstationCreateItemPayload made (dangerLevel aside)', () => {
    const file: GrimoireFileItem = {
      ...fullGrimoireItem(), status: 'open', answer: undefined, delivery: undefined, clarifications: undefined,
    } as unknown as GrimoireFileItem;
    const body = grimoireFileToWordstationCreate(file, { sourceKey: 'grimoire:conv-1:0123456789abcdef', vaultName: 'notebooks' });
    expect(body).toEqual({
      type: 'decision',
      title: 'Pick a plan',
      question: 'Which plan should we take?',
      detail: '**Two** choices.',
      links: [
        { kind: 'obsidian-note', label: 'plan.md#Risks', href: 'obsidian://open?vault=notebooks&file=Development%2Fplan.md&heading=Risks', vault: 'notebooks', file: 'Development/plan.md', heading: 'Risks' },
        { kind: 'obsidian-note', label: 'other.md', href: 'obsidian://open?vault=notebooks&file=notes%2Fother.md', vault: 'notebooks', file: 'notes/other.md' },
      ],
      options: [
        { id: 'a', label: 'Plan A', description: 'fast', style: 'primary' },
        { id: 'b', label: 'Plan B' },
      ],
      allowFreeform: true,
      source: {
        system: 'grimoire',
        key: 'grimoire:conv-1:0123456789abcdef',
        ref: { conversationId: 'conv-1', providerId: 'claude', projectId: 'proj-1', roleNotePath: 'Development/roles/PM.md' },
        displayName: 'Planning thread',
        parentRef: 'conv-parent',
      },
      deliverTo: {
        mode: 'adapter',
        adapter: 'grimoire',
        target: { conversationId: 'conv-1', providerId: 'claude', projectId: 'proj-1', roleNotePath: 'Development/roles/PM.md' },
        idempotencyGuarantee: 'guaranteed',
      },
      dueAt: '2026-12-31',
    });
  });

  it('a task asked today goes with allowFreeform true, so wordstation takes a note on it', () => {
    expect(ask({ kind: 'task' }).item.allowFreeform).toBe(true);
  });
});

describe('v0.1.1 small fixes', () => {
  it('the last net names the error it caught', () => {
    const payload = { ...fullGrimoireItem() } as Record<string, unknown>;
    Object.defineProperty(payload, 'title', { enumerable: true, get() { throw new TypeError('boom'); } });
    const read = decodeGrimoireFileItem(payload);
    expect(read).toMatchObject({ ok: false, reason: 'corrupt' });
    expect(!read.ok && read.message).toBe('The inbox record could not be read. (TypeError: boom)');
  });

  it('a link with no file (`#only`) is dropped, not written back as an obsidian:// URL', () => {
    const file = { ...fullGrimoireItem(), links: ['#only', 'notes/other.md', ' #x'] };
    const read = decodeGrimoireFileItem(file);
    if (!read.ok) throw new Error(read.message);
    expect(read.value.item.links.map(link => link.file)).toEqual(['notes/other.md']);
    expect(toGrimoireFileItem(read.value).links).toEqual(['notes/other.md']);
    const onlyBad = decodeGrimoireFileItem({ ...fullGrimoireItem(), links: ['#only'] });
    if (!onlyBad.ok) throw new Error(onlyBad.message);
    expect(toGrimoireFileItem(onlyBad.value).links).toBeUndefined();
  });
});
