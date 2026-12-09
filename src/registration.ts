import { validateAskHumanArgs, type AskHumanArgs } from './ask.js';
import { ASK_LIMITS } from './constants.js';
import { threadOf } from './held.js';
import { vaultPathToLink } from './links.js';
import { normalizeQuestion } from './text.js';
import type { DeliveryTarget, InboxRecord, ItemSource } from './types.js';

/**
 * What one `ask_human` call does, decided without touching storage.
 *
 * Source keys: `grimoire:<conversationId>:<16 hex of sha256>` — see
 * `sourceKeyHashInput` / `formatSourceKey`. The hash function is the caller's
 * (no `node:crypto` here); with SHA-256 the key is the one Grimoire makes
 * today.
 */

export type RegistrationRefusal = 'invalid' | 'limit-thread' | 'limit-total';

export interface RegistrationInput {
  readonly args: AskHumanArgs;
  /** Must carry `ref.conversationId`: duplicates and limits are per thread. */
  readonly source: ItemSource;
  readonly deliverTo: DeliveryTarget;
  /** Every record the store can read. */
  readonly existing: readonly InboxRecord[];
  /** ISO time. */
  readonly now: string;
  /** The person's local date, `YYYY-MM-DD`. */
  readonly today: string;
  readonly newId: () => string;
  /** For `obsidian-note` links. */
  readonly vaultName?: string | null | undefined;
}

export type RegistrationPlan =
  | { readonly kind: 'create'; readonly record: InboxRecord }
  | { readonly kind: 'duplicate'; readonly record: InboxRecord }
  | { readonly kind: 'refuse'; readonly reason: RegistrationRefusal; readonly message: string };

/**
 * The order is deliberate: a duplicate is answered with the item already
 * open even when the thread is at its limit, because asking again is not
 * asking for more.
 */
export function planRegistration(input: RegistrationInput): RegistrationPlan {
  const validation = validateAskHumanArgs(input.args, input.today);
  if (!validation.ok) return { kind: 'refuse', reason: 'invalid', message: validation.message };
  const value = validation.value;

  const thread = threadOf(input);
  const open = input.existing.filter(record => record.item.status === 'open');
  const fromThisThread = open.filter(record => thread !== null && threadOf(record.item) === thread);
  const normalized = normalizeQuestion(value.question);
  const duplicate = fromThisThread.find(record => normalizeQuestion(record.item.question) === normalized);
  if (duplicate) return { kind: 'duplicate', record: duplicate };

  if (fromThisThread.length >= ASK_LIMITS.openPerThread) {
    return {
      kind: 'refuse',
      reason: 'limit-thread',
      message: `This conversation already has ${ASK_LIMITS.openPerThread} open inbox items. `
        + 'Wait for answers, or withdraw one you no longer need with withdraw_human_request.',
    };
  }
  if (open.length >= ASK_LIMITS.openTotal) {
    return {
      kind: 'refuse',
      reason: 'limit-total',
      message: `The inbox is full (${ASK_LIMITS.openTotal} open items); tell the person in your reply instead.`,
    };
  }

  return {
    kind: 'create',
    record: {
      item: {
        id: input.newId(),
        type: value.type,
        status: 'open',
        title: value.title,
        question: value.question,
        detail: value.detail,
        options: value.options,
        allowFreeform: value.allowFreeform,
        links: value.links.map(link => vaultPathToLink(link, input.vaultName ?? null)),
        dueAt: value.dueAt,
        source: input.source,
        deliverTo: input.deliverTo,
        withdrawnBy: null,
        withdrawnAt: null,
        statusReason: null,
        clarifications: [],
        revision: 1,
        createdAt: input.now,
        updatedAt: input.now,
      },
      answer: null,
      delivery: null,
    },
  };
}

/** What Grimoire hashes for a source key: `<conversationId>\0<normalized question>` (UTF-8). */
export function sourceKeyHashInput(conversationId: string, question: string): string {
  return `${conversationId}\0${normalizeQuestion(question)}`;
}

/**
 * `grimoire:<conversationId>:<hash16>[:<suffix>]`. `hashHex` is the hex digest
 * of `sourceKeyHashInput(…)`; only its first 16 characters are used.
 */
export function formatSourceKey(conversationId: string, hashHex: string, suffix?: string, system = 'grimoire'): string {
  const hash = hashHex.slice(0, 16);
  return suffix ? `${system}:${conversationId}:${hash}:${suffix}` : `${system}:${conversationId}:${hash}`;
}
