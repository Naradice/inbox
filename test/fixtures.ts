import { randomBytes } from 'node:crypto';

import {
  createUlid,
  fromGrimoireFileItem,
  planRegistration,
  type AskHumanArgs,
  type DeliveryTarget,
  type GrimoireFileItem,
  type InboxRecord,
  type ItemSource,
} from '../src/index.js';

export const NOW = '2026-12-09T13:00:00.000Z';
export const LATER = '2026-12-09T13:05:00.000Z';
export const TODAY = '2026-12-09';

export const bytes = (n: number): Uint8Array => new Uint8Array(randomBytes(n));
export const newId = (): string => createUlid(Date.parse(NOW), bytes);

export function source(conversationId = 'conv-1', key = `k-${conversationId}-${Math.random()}`): ItemSource {
  return { system: 'grimoire', key, ref: { conversationId, providerId: 'claude' }, displayName: 'Thread', parentRef: null };
}

export const adapterTarget: DeliveryTarget = {
  mode: 'adapter',
  adapter: 'grimoire',
  target: { conversationId: 'conv-1' },
  idempotencyGuarantee: 'guaranteed',
};

/** A fresh open record made the way `ask_human` makes one. */
export function ask(args: Partial<AskHumanArgs> = {}, options: { conversationId?: string; deliverTo?: DeliveryTarget; existing?: InboxRecord[] } = {}): InboxRecord {
  const plan = planRegistration({
    args: { kind: 'decision', question: 'Which one?', ...args },
    source: source(options.conversationId),
    deliverTo: options.deliverTo ?? adapterTarget,
    existing: options.existing ?? [],
    now: NOW,
    today: TODAY,
    newId,
  });
  if (plan.kind !== 'create') throw new Error(`expected create, got ${plan.kind}: ${'message' in plan ? plan.message : ''}`);
  return plan.record;
}

export function decision(): InboxRecord {
  return ask({ options: [{ label: 'A' }, { label: 'B', recommended: true }], allowFreeform: false });
}

/** A Grimoire file item with every optional field set. */
export function fullGrimoireItem(): GrimoireFileItem {
  return {
    id: '3f1c2b9e-1111-4a5b-9c8d-000000000001',
    kind: 'decision',
    status: 'answered',
    title: 'Pick a plan',
    question: 'Which plan should we take?',
    detail: '**Two** choices.',
    options: [
      { id: 'a', label: 'Plan A', description: 'fast', recommended: true },
      { id: 'b', label: 'Plan B' },
    ],
    allowFreeform: true,
    links: ['Development/plan.md#Risks', 'notes/other.md'],
    dueAt: '2026-12-31',
    createdAt: 1_765_000_000_000,
    origin: {
      conversationId: 'conv-1',
      providerId: 'claude',
      projectId: 'proj-1',
      threadTitle: 'Planning thread',
      roleNotePath: 'Development/roles/PM.md',
      parentConversationId: 'conv-parent',
    },
    answer: { optionId: 'a', text: 'go', answeredAt: 1_765_000_100_000 },
    delivery: { state: 'failed', attempts: 2, lastAttemptAt: 1_765_000_200_000, lastError: 'unreadable', deliveredAt: 0 },
    clarifications: [
      { by: 'person', text: 'Why A?', at: 1_765_000_050_000 },
      { by: 'thread', text: 'Because.', at: 1_765_000_060_000 },
    ],
  };
}

export function grimoireRecord(file: GrimoireFileItem = fullGrimoireItem()): InboxRecord {
  return fromGrimoireFileItem(file);
}
