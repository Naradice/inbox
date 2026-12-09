import type {
  DeliveryState,
  DeliveryTriggerKind,
  IdempotencyGuarantee,
  OptionStyle,
  RetryPolicy,
} from '../constants.js';
import type { InboxDelivery, InboxLink, InboxOption, InboxRecord, Result } from '../types.js';
import { fromGrimoireFileItem, toGrimoireFileItem, type FromGrimoireOptions, type GrimoireFileItem, type GrimoireFileItemInput } from './grimoireFile.js';


/**
 * Wordstation's wire shapes (`/api/v1`) and the common shape. Wordstation's
 * names are the common names; what differs is that wordstation omits instead
 * of `null` in a few places, keeps every answer and delivery apart, and has
 * fields the shared module leaves out (approval, relay, danger level, stale,
 * attachments, `typePayload`, external sync).
 */

export interface WordstationLinkWire {
  kind: 'url' | 'obsidian-note';
  label: string;
  href: string;
  vault?: string;
  file?: string;
  heading?: string;
}

export interface WordstationOptionWire {
  id: string;
  label: string;
  description?: string;
  style?: OptionStyle;
}

export interface WordstationItemWire {
  id: string;
  type: string;
  title: string;
  question: string;
  detail: string | null;
  links: readonly WordstationLinkWire[];
  options: readonly WordstationOptionWire[];
  allowFreeform: boolean;
  source: { system: string; key: string; ref: Record<string, unknown>; displayName: string; url?: string; parentRef?: string };
  deliverTo: { mode: 'adapter' | 'none'; adapter?: string; target?: Record<string, unknown>; idempotencyGuarantee: IdempotencyGuarantee };
  status: string;
  statusReason: string | null;
  withdrawnBy: 'source' | 'person' | 'system' | null;
  revision: number;
  dueAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Present on wordstation items; checked so a dangerous item is not taken as a plain one. */
  dangerLevel?: string;
}

export interface WordstationAnswerWire {
  id: string;
  optionId: string | null;
  text: string | null;
  createdAt: string;
}

export interface WordstationDeliveryWire {
  id: string;
  triggerKind?: string;
  state: DeliveryState;
  retryPolicy?: RetryPolicy;
  waitsForPerson?: boolean;
  attemptCount: number;
  nextRetryAt?: string | null;
  lastErrorCode: string | null;
  lastErrorMessage?: string | null;
  lastAttemptAt?: string | null;
  deliveredAt?: string | null;
  updatedAt: string;
}

/** The body of `POST /api/v1/items` for the part the shared module knows. */
export interface WordstationCreateItemBody {
  type: 'decision' | 'task';
  title: string;
  question: string;
  detail?: string;
  links?: WordstationLinkWire[];
  options?: WordstationOptionWire[];
  allowFreeform: boolean;
  source: { system: string; key: string; ref: Record<string, unknown>; displayName: string; parentRef?: string };
  deliverTo: { mode: 'adapter' | 'none'; adapter?: string; target?: Record<string, unknown>; idempotencyGuarantee: IdempotencyGuarantee };
  dueAt?: string;
}

export type WordstationReadRefusal = 'unsupported';

const SUPPORTED_STATUSES = new Set(['open', 'answered', 'withdrawn', 'orphaned']);
const TRIGGERS = new Set<string>(['answer', 'person_dismiss']);

function linkFromWire(link: WordstationLinkWire): InboxLink {
  return {
    kind: link.kind,
    label: link.label,
    href: link.href,
    vault: link.vault ?? null,
    file: link.file ?? null,
    heading: link.heading ?? null,
  };
}

function optionFromWire(option: WordstationOptionWire): InboxOption {
  return { id: option.id, label: option.label, description: option.description ?? null, style: option.style ?? null };
}

function deliveryFromWire(delivery: WordstationDeliveryWire, withdrawn: boolean): InboxDelivery {
  const trigger = delivery.triggerKind && TRIGGERS.has(delivery.triggerKind)
    ? delivery.triggerKind as DeliveryTriggerKind
    : (withdrawn ? 'person_dismiss' : 'answer');
  return {
    id: delivery.id,
    triggerKind: trigger,
    state: delivery.state,
    retryPolicy: delivery.retryPolicy ?? 'auto',
    held: false,
    waitsForPerson: delivery.waitsForPerson ?? false,
    attemptCount: delivery.attemptCount,
    lastAttemptAt: delivery.lastAttemptAt ?? null,
    nextRetryAt: delivery.nextRetryAt ?? null,
    lastErrorCode: delivery.lastErrorCode,
    lastErrorMessage: delivery.lastErrorMessage ?? null,
    deliveredAt: delivery.deliveredAt ?? null,
  };
}

/**
 * A wordstation item with its latest answer and delivery, in the common
 * shape. Refuses what the shared module does not cover (`approval`, `relay`,
 * `stale`, a high danger level) rather than reading it as something else.
 */
export function fromWordstation(
  item: WordstationItemWire,
  answer: WordstationAnswerWire | null,
  delivery: WordstationDeliveryWire | null,
): Result<InboxRecord, WordstationReadRefusal> {
  if (item.type !== 'decision' && item.type !== 'task') {
    return { ok: false, reason: 'unsupported', message: `Item type "${item.type}" is not covered by the shared rules.` };
  }
  if (!SUPPORTED_STATUSES.has(item.status)) {
    return { ok: false, reason: 'unsupported', message: `Item status "${item.status}" is not covered by the shared rules.` };
  }
  if (item.dangerLevel !== undefined && item.dangerLevel !== 'normal') {
    return { ok: false, reason: 'unsupported', message: `Danger level "${item.dangerLevel}" is not covered by the shared rules.` };
  }
  const withdrawn = item.status === 'withdrawn';
  return {
    ok: true,
    value: {
      item: {
        id: item.id,
        type: item.type,
        status: item.status as InboxRecord['item']['status'],
        title: item.title,
        question: item.question,
        detail: item.detail,
        options: item.options.map(optionFromWire),
        allowFreeform: item.allowFreeform,
        links: item.links.map(linkFromWire),
        dueAt: item.dueAt,
        source: {
          system: item.source.system,
          key: item.source.key,
          ref: item.source.ref,
          displayName: item.source.displayName,
          parentRef: item.source.parentRef ?? null,
        },
        deliverTo: {
          mode: item.deliverTo.mode,
          adapter: item.deliverTo.adapter ?? null,
          target: item.deliverTo.target ?? null,
          idempotencyGuarantee: item.deliverTo.idempotencyGuarantee,
        },
        withdrawnBy: withdrawn ? (item.withdrawnBy ?? 'source') : null,
        withdrawnAt: withdrawn ? item.updatedAt : null,
        statusReason: item.statusReason,
        clarifications: [],
        revision: item.revision,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      },
      answer: answer
        ? { id: answer.id, optionId: answer.optionId, text: answer.text || null, answeredAt: answer.createdAt }
        : null,
      delivery: delivery ? deliveryFromWire(delivery, withdrawn) : null,
    },
  };
}

/** The common item as a wordstation registration body. `null`s are left out. */
export function toWordstationCreateItem(record: InboxRecord): WordstationCreateItemBody {
  const { item } = record;
  return {
    type: item.type,
    title: item.title.slice(0, 120),
    question: item.question,
    ...(item.detail !== null ? { detail: item.detail } : {}),
    ...(item.links.length > 0
      ? {
        links: item.links.map(link => ({
          kind: link.kind,
          label: link.label,
          href: link.href,
          ...(link.vault !== null ? { vault: link.vault } : {}),
          ...(link.file !== null ? { file: link.file } : {}),
          ...(link.heading !== null ? { heading: link.heading } : {}),
        })),
      }
      : {}),
    ...(item.options.length > 0
      ? {
        options: item.options.map(option => ({
          id: option.id,
          label: option.label,
          ...(option.description !== null ? { description: option.description } : {}),
          ...(option.style !== null ? { style: option.style } : {}),
        })),
      }
      : {}),
    allowFreeform: item.allowFreeform,
    source: {
      system: item.source.system,
      key: item.source.key,
      ref: { ...item.source.ref },
      displayName: item.source.displayName,
      ...(item.source.parentRef !== null ? { parentRef: item.source.parentRef } : {}),
    },
    deliverTo: {
      mode: item.deliverTo.mode,
      ...(item.deliverTo.adapter !== null ? { adapter: item.deliverTo.adapter } : {}),
      ...(item.deliverTo.target !== null ? { target: { ...item.deliverTo.target } } : {}),
      idempotencyGuarantee: item.deliverTo.idempotencyGuarantee,
    },
    ...(item.dueAt !== null ? { dueAt: item.dueAt } : {}),
  };
}

// ---------------------------------------------------------------- G ↔ W, through the common shape

/** A Grimoire file item as a wordstation registration body. */
export function grimoireFileToWordstationCreate(
  file: GrimoireFileItemInput,
  options: FromGrimoireOptions & { readonly sourceKey: string },
): WordstationCreateItemBody {
  return toWordstationCreateItem(fromGrimoireFileItem(file, options));
}

/** A wordstation item (with its latest answer and delivery) as a Grimoire file item. */
export function wordstationToGrimoireFile(
  item: WordstationItemWire,
  answer: WordstationAnswerWire | null,
  delivery: WordstationDeliveryWire | null,
): Result<GrimoireFileItem, WordstationReadRefusal> {
  const read = fromWordstation(item, answer, delivery);
  return read.ok ? { ok: true, value: toGrimoireFileItem(read.value) } : read;
}
