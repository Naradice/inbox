/**
 * Contract: the two layers of limits (L1 list #30–#38 #40).
 * `ask_human` (inner, Grimoire's values) and storage (outer, wordstation's).
 */
import { describe, expect, it } from 'vitest';

import {
  ASK_LIMITS,
  CreateItemInputSchema,
  STORAGE_LIMITS,
  validateAnswer,
  validateAskHumanArgs,
  type AskHumanArgs,
} from '../../src/index.js';
import { ask, decision, source, TODAY } from '../fixtures.js';

const validate = (args: Partial<AskHumanArgs>) => validateAskHumanArgs({ kind: 'decision', question: 'q?', ...args }, TODAY);
const store = (input: Record<string, unknown>) => CreateItemInputSchema.safeParse({
  type: 'decision',
  question: 'q?',
  source: source(),
  deliverTo: { mode: 'none', adapter: null, target: null, idempotencyGuarantee: 'none' },
  ...input,
}).success;
const opt = (id: string, label = id, description: string | null = null) => ({ id, label, description, style: null });

describe('#30 question', () => {
  it('ask: trimmed, 1–300', () => {
    expect(validate({ question: '  hi  ' })).toMatchObject({ ok: true, value: { question: 'hi' } });
    expect(validate({ question: '   ' }).ok).toBe(false);
    expect(validate({ question: 'x'.repeat(300) }).ok).toBe(true);
    expect(validate({ question: 'x'.repeat(301) }).ok).toBe(false);
  });
  it('storage: 1–4000', () => {
    expect(store({ question: 'x'.repeat(4000) })).toBe(true);
    expect(store({ question: 'x'.repeat(4001) })).toBe(false);
    expect(store({ question: '' })).toBe(false);
  });
});

describe('#31 detail', () => {
  it('ask: at most 2000; empty is none', () => {
    expect(validate({ detail: 'x'.repeat(2000) }).ok).toBe(true);
    expect(validate({ detail: 'x'.repeat(2001) }).ok).toBe(false);
    expect(validate({ detail: '  ' })).toMatchObject({ ok: true, value: { detail: null } });
  });
  it('storage: at most 32000', () => {
    expect(store({ detail: 'x'.repeat(32000) })).toBe(true);
    expect(store({ detail: 'x'.repeat(32001) })).toBe(false);
  });
});

describe('#32 title', () => {
  it('ask: the question when none; white space collapsed; cut at 80 with …', () => {
    expect(validate({ question: 'a  b\nc' })).toMatchObject({ ok: true, value: { title: 'a b c' } });
    const long = validate({ title: 'y'.repeat(100) });
    expect(long.ok && long.value.title).toBe(`${'y'.repeat(79)}…`);
  });
  it('storage: at most 120', () => {
    expect(store({ title: 'x'.repeat(120) })).toBe(true);
    expect(store({ title: 'x'.repeat(121) })).toBe(false);
  });
});

describe('#33 number of options', () => {
  it('ask: a decision has 2–6, or none with a written answer', () => {
    expect(validate({ options: [{ label: 'A' }] }).ok).toBe(false);
    expect(validate({ options: Array.from({ length: 6 }, (_, i) => ({ label: `o${i}` })) }).ok).toBe(true);
    expect(validate({ options: Array.from({ length: 7 }, (_, i) => ({ label: `o${i}` })) }).ok).toBe(false);
    expect(validate({}).ok).toBe(true);
    expect(validate({ allowFreeform: false }).ok).toBe(false);
  });
  it('ask: a task has none', () => {
    expect(validate({ kind: 'task', options: [{ label: 'A' }, { label: 'B' }] }).ok).toBe(false);
  });
  it('storage: 0–20, a task may have some', () => {
    expect(store({ type: 'task', options: [opt('a')] })).toBe(true);
    expect(store({ options: Array.from({ length: 20 }, (_, i) => opt(`o${i}`)) })).toBe(true);
    expect(store({ options: Array.from({ length: 21 }, (_, i) => opt(`o${i}`)) })).toBe(false);
  });
});

describe('#34 option text', () => {
  it('ask: label 1–80, description ≤ 300', () => {
    expect(validate({ options: [{ label: 'x'.repeat(80) }, { label: 'b' }] }).ok).toBe(true);
    expect(validate({ options: [{ label: 'x'.repeat(81) }, { label: 'b' }] }).ok).toBe(false);
    expect(validate({ options: [{ label: 'a', description: 'd'.repeat(301) }, { label: 'b' }] }).ok).toBe(false);
  });
  it('storage: label 1–300, description ≤ 1000', () => {
    expect(store({ options: [opt('a', 'x'.repeat(300), 'd'.repeat(1000))] })).toBe(true);
    expect(store({ options: [opt('a', 'x'.repeat(301))] })).toBe(false);
    expect(store({ options: [opt('a', 'a', 'd'.repeat(1001))] })).toBe(false);
  });
});

describe('#35 recommended options', () => {
  it('ask: at most one, stored as style primary', () => {
    expect(validate({ options: [{ label: 'a', recommended: true }, { label: 'b', recommended: true }] }).ok).toBe(false);
    const one = validate({ options: [{ label: 'a', recommended: true }, { label: 'b' }] });
    expect(one.ok && one.value.options.map(o => o.style)).toEqual(['primary', null]);
  });
  it('storage: no limit', () => {
    expect(store({ options: [{ ...opt('a'), style: 'primary' }, { ...opt('b'), style: 'primary' }] })).toBe(true);
  });
});

describe('#36 links', () => {
  it('ask: ≤ 8 vault-relative paths', () => {
    expect(validate({ links: ['a.md#h', 'b/c.md'] }).ok).toBe(true);
    for (const bad of ['/abs.md', 'C:/x.md', '../up.md', 'https://example.org', '#only']) {
      expect(validate({ links: [bad] }).ok, bad).toBe(false);
    }
    expect(validate({ links: Array.from({ length: 9 }, (_, i) => `n${i}.md`) }).ok).toBe(false);
  });
  it('storage: ≤ 20, URLs allowed, href ≤ 2000', () => {
    const url = (href: string) => ({ kind: 'url', label: 'l', href, vault: null, file: null, heading: null });
    expect(store({ links: [url('https://example.org')] })).toBe(true);
    expect(store({ links: Array.from({ length: 21 }, () => url('https://e.org')) })).toBe(false);
    expect(store({ links: [url('h'.repeat(2001))] })).toBe(false);
  });
});

describe('#37 due date', () => {
  it('ask: a real date, not before today', () => {
    expect(validate({ due: TODAY }).ok).toBe(true);
    expect(validate({ due: '2026-12-08' }).ok).toBe(false);
    expect(validate({ due: '2027-02-31' }).ok).toBe(false);
    expect(validate({ due: '2027/01/01' }).ok).toBe(false);
  });
  it('storage: a real date; the past is allowed (sync from elsewhere)', () => {
    expect(store({ dueAt: '2020-01-01' })).toBe(true);
    expect(store({ dueAt: '2026-02-31' })).toBe(false);
  });
});

describe('#38 written answer default', () => {
  it('true for a decision and for a task', () => {
    const plain = validate({});
    expect(plain.ok && plain.value.allowFreeform).toBe(true);
    const task = validate({ kind: 'task' });
    expect(task.ok && task.value.allowFreeform).toBe(true);
  });
});

describe('#40 answer rules', () => {
  it('white space alone is no text', () => {
    const open = ask();
    expect(validateAnswer(open.item, { text: '   ' }).ok).toBe(false);
    expect(validateAnswer(open.item, { text: '  ok ' })).toEqual({ ok: true, value: { optionId: null, text: 'ok' } });
  });
  it('a decision without written answers refuses text, even next to an option', () => {
    const item = decision().item;
    expect(validateAnswer(item, { optionId: 'a', text: 'note' }).ok).toBe(false);
    expect(validateAnswer(item, { optionId: 'a' }).ok).toBe(true);
    expect(validateAnswer(item, { optionId: 'z' }).ok).toBe(false);
    expect(validateAnswer(item, {}).ok).toBe(false);
  });
  it('a task is done with nothing, and takes a note whatever allowFreeform says', () => {
    const task = ask({ kind: 'task', allowFreeform: false }).item;
    expect(validateAnswer(task, {})).toEqual({ ok: true, value: { optionId: null, text: null } });
    expect(validateAnswer(task, { text: 'done, see log' }).ok).toBe(true);
    expect(validateAnswer(task, { optionId: 'a' }).ok).toBe(false);
  });
  it('a task refuses a chosen option, even when it has options (G: a task is not chosen)', () => {
    const task = ask({ kind: 'task' }).item;
    const withOptions = { ...task, options: [{ id: 'a', label: 'A', description: null, style: null }] };
    expect(validateAnswer(withOptions, { optionId: 'a' })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(validateAnswer(withOptions, { text: 'done' }).ok).toBe(true);
  });
});

describe('the layers nest', () => {
  it('ask limits are inside storage limits', () => {
    expect(ASK_LIMITS.question).toBeLessThanOrEqual(STORAGE_LIMITS.question);
    expect(ASK_LIMITS.detail).toBeLessThanOrEqual(STORAGE_LIMITS.detail);
    expect(ASK_LIMITS.title).toBeLessThanOrEqual(STORAGE_LIMITS.title);
    expect(ASK_LIMITS.maxOptions).toBeLessThanOrEqual(STORAGE_LIMITS.options);
    expect(ASK_LIMITS.optionLabel).toBeLessThanOrEqual(STORAGE_LIMITS.optionLabel);
    expect(ASK_LIMITS.optionDescription).toBeLessThanOrEqual(STORAGE_LIMITS.optionDescription);
    expect(ASK_LIMITS.links).toBeLessThanOrEqual(STORAGE_LIMITS.links);
  });
  it('the largest ask fits storage', () => {
    const record = ask({
      question: 'q'.repeat(300),
      detail: 'd'.repeat(2000),
      title: 't'.repeat(200),
      options: Array.from({ length: 6 }, (_, i) => ({ label: `${i}`.repeat(80), description: 'x'.repeat(300), recommended: i === 0 })),
      links: Array.from({ length: 8 }, (_, i) => `folder/${'n'.repeat(100)}${i}.md#${'h'.repeat(50)}`),
      due: '2099-12-31',
    });
    const { item } = record;
    expect(CreateItemInputSchema.safeParse({
      type: item.type, title: item.title, question: item.question, detail: item.detail, options: item.options,
      allowFreeform: item.allowFreeform, links: item.links, dueAt: item.dueAt, source: item.source, deliverTo: item.deliverTo,
    }).success).toBe(true);
  });
});
