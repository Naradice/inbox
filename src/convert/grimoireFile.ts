import { z } from 'zod';

import { msToIso, isoToMs } from '../ids.js';
import { linkToVaultPath, vaultPathToLink } from '../links.js';
import { decideAfterFailure, nextAutoRetryMs } from '../retry.js';
import type { InboxDelivery, InboxRecord, Result } from '../types.js';
import { errorFromGrimoire, errorToGrimoire } from './errorCodes.js';

/**
 * Grimoire's file shape (`.grimoire/inbox/<id>.json`, envelope version 1) and
 * the common shape. The file shape does not change: Grimoire reads and writes
 * it as before, and converts at the edge.
 *
 * Reading is tolerant, the way Grimoire reads its files: unknown fields are
 * dropped, optional fields may be missing, `recommended`/`held` count only
 * when exactly `true`, and an old sentence in `lastError` is still read.
 */

export const GRIMOIRE_FILE_SCHEMA_VERSION = 1;

const finite = z.number().refine(Number.isFinite, 'Must be a finite number');
/** Epoch ms that is a date (`new Date(ms)` is valid): anything else is corrupt, not a throw later. */
const time = finite.refine(ms => !Number.isNaN(new Date(ms).getTime()), 'Must be a time');
/** `true`, or absent: any other value reads as absent (Grimoire reads only `=== true`). */
const trueOnly = z.literal(true).optional().catch(undefined);

export const GrimoireFileOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  recommended: trueOnly,
});

export const GrimoireFileOriginSchema = z.object({
  conversationId: z.string(),
  providerId: z.string(),
  projectId: z.string().optional(),
  threadTitle: z.string(),
  roleNotePath: z.string().optional(),
  parentConversationId: z.string().optional(),
});

export const GrimoireFileItemSchema = z.object({
  id: z.string(),
  kind: z.enum(['decision', 'task']),
  status: z.enum(['open', 'answered', 'withdrawn', 'orphaned']),
  title: z.string(),
  question: z.string(),
  detail: z.string().optional(),
  options: z.array(GrimoireFileOptionSchema).optional(),
  allowFreeform: z.boolean(),
  links: z.array(z.string()).optional(),
  dueAt: z.string().optional(),
  createdAt: time,
  origin: GrimoireFileOriginSchema,
  answer: z.object({
    optionId: z.string().optional(),
    text: z.string().optional(),
    answeredAt: time,
  }).optional(),
  delivery: z.object({
    state: z.enum(['pending', 'delivering', 'delivered', 'failed', 'skipped']),
    /** Attempts made: a whole number, 0 or more (2.5, -1, `Infinity` are corrupt). */
    attempts: z.number().int().nonnegative(),
    lastAttemptAt: time,
    lastError: z.string().optional(),
    deliveredAt: time,
    held: trueOnly,
  }).optional(),
  withdrawn: z.object({
    at: time,
    by: z.enum(['thread', 'person']),
  }).optional(),
  clarifications: z.array(z.object({
    by: z.enum(['person', 'thread']),
    text: z.string(),
    at: time,
  })).optional(),
});

/** A file item as read (`GrimoireFileItemSchema`); a `GrimoireFileItem` is one too. */
export type GrimoireFileItemInput = z.output<typeof GrimoireFileItemSchema>;

/** The file envelope. `payload` is read with `GrimoireFileItemSchema`. */
export const GrimoireFileEnvelopeSchema = z.object({
  schemaVersion: z.number().int(),
  recordId: z.string(),
  revision: z.number().int().nonnegative(),
  updatedAt: time,
  payload: z.unknown(),
});

/** An item as Grimoire writes it: optional fields are left out, never `null`. */
export interface GrimoireFileItem {
  id: string;
  kind: 'decision' | 'task';
  status: 'open' | 'answered' | 'withdrawn' | 'orphaned';
  title: string;
  question: string;
  detail?: string;
  options?: { id: string; label: string; description?: string; recommended?: true }[];
  allowFreeform: boolean;
  links?: string[];
  dueAt?: string;
  createdAt: number;
  origin: {
    conversationId: string;
    providerId: string;
    projectId?: string;
    threadTitle: string;
    roleNotePath?: string;
    parentConversationId?: string;
  };
  answer?: { optionId?: string; text?: string; answeredAt: number };
  delivery?: {
    state: 'pending' | 'delivering' | 'delivered' | 'failed' | 'skipped';
    attempts: number;
    lastAttemptAt: number;
    lastError?: string;
    deliveredAt: number;
    held?: true;
  };
  withdrawn?: { at: number; by: 'thread' | 'person' };
  clarifications?: { by: 'person' | 'thread'; text: string; at: number }[];
}

export interface FromGrimoireOptions {
  /** The envelope's revision; 1 when unknown. */
  readonly revision?: number | undefined;
  /** The envelope's `updatedAt` (ms); the latest time on the item when unknown. */
  readonly updatedAt?: number | undefined;
  /**
   * `source.key`. Grimoire's files have none; by default `grimoire-file:<id>`.
   * To register in wordstation, pass the key Grimoire derives
   * (`formatSourceKey`).
   */
  readonly sourceKey?: string | undefined;
  readonly vaultName?: string | null | undefined;
}

const ORIGIN_REF_KEYS = ['conversationId', 'providerId', 'projectId', 'roleNotePath'] as const;

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Whether a file link names a file before its `#heading`. */
function hasFile(link: string): boolean {
  return (link.split('#')[0] ?? '').trim() !== '';
}

function zeroIsNull(ms: number): string | null {
  return ms > 0 ? msToIso(ms) : null;
}

/** A decoded file item in the common shape. */
export function fromGrimoireFileItem(file: GrimoireFileItemInput, options: FromGrimoireOptions = {}): InboxRecord {
  const origin = file.origin;
  const ref: Record<string, unknown> = {};
  for (const key of ORIGIN_REF_KEYS) {
    if (origin[key] !== undefined) ref[key] = origin[key];
  }
  const times = [
    file.createdAt,
    file.answer?.answeredAt ?? 0,
    file.delivery?.lastAttemptAt ?? 0,
    file.delivery?.deliveredAt ?? 0,
    file.withdrawn?.at ?? 0,
    ...(file.clarifications ?? []).map(entry => entry.at),
  ];
  const updatedAt = options.updatedAt ?? Math.max(...times);

  let delivery: InboxDelivery | null = null;
  if (file.delivery) {
    const error = errorFromGrimoire(file.delivery.lastError);
    // Grimoire keeps no retry plan in the file: work it out again from the
    // attempt (the same rule `failDelivery` used), so a failed delivery read
    // back is either due for retry or waits for a person, never neither.
    const lastAttemptAt = zeroIsNull(file.delivery.lastAttemptAt);
    const afterFailure = file.delivery.state === 'failed'
      ? decideAfterFailure('auto', file.delivery.attempts, error.code, lastAttemptAt ?? msToIso(0))
      : { waitsForPerson: false, nextRetryAt: null };
    delivery = {
      id: null,
      triggerKind: file.status === 'withdrawn' ? 'person_dismiss' : 'answer',
      state: file.delivery.state,
      retryPolicy: 'auto',
      held: file.delivery.held === true && file.delivery.state === 'pending',
      waitsForPerson: afterFailure.waitsForPerson,
      attemptCount: file.delivery.attempts,
      lastAttemptAt,
      nextRetryAt: afterFailure.nextRetryAt,
      lastErrorCode: error.code,
      lastErrorMessage: error.message,
      deliveredAt: zeroIsNull(file.delivery.deliveredAt),
    };
  }

  return {
    item: {
      id: file.id,
      type: file.kind,
      status: file.status,
      title: file.title,
      question: file.question,
      detail: file.detail ?? null,
      options: (file.options ?? []).map(option => ({
        id: option.id,
        label: option.label,
        description: option.description ?? null,
        style: option.recommended ? 'primary' : null,
      })),
      allowFreeform: file.allowFreeform,
      // A link with no file (`#only`) names no note: it is dropped, not
      // turned into `obsidian://open?file=&heading=only` (Grimoire refuses it).
      links: (file.links ?? []).filter(hasFile).map(link => vaultPathToLink(link, options.vaultName ?? null)),
      dueAt: file.dueAt ?? null,
      source: {
        system: 'grimoire',
        key: options.sourceKey ?? `grimoire-file:${file.id}`,
        ref,
        displayName: origin.threadTitle,
        parentRef: origin.parentConversationId ?? null,
      },
      deliverTo: {
        mode: 'adapter',
        adapter: 'grimoire',
        target: { ...ref },
        idempotencyGuarantee: 'guaranteed',
      },
      withdrawnBy: file.withdrawn ? (file.withdrawn.by === 'thread' ? 'source' : 'person') : null,
      withdrawnAt: file.withdrawn ? msToIso(file.withdrawn.at) : null,
      statusReason: null,
      clarifications: (file.clarifications ?? []).map(entry => ({ by: entry.by, text: entry.text, at: msToIso(entry.at) })),
      revision: options.revision ?? 1,
      createdAt: msToIso(file.createdAt),
      updatedAt: msToIso(updatedAt),
    },
    answer: file.answer
      ? {
        id: null,
        optionId: file.answer.optionId || null,
        text: file.answer.text || null,
        answeredAt: msToIso(file.answer.answeredAt),
      }
      : null,
    delivery,
  };
}

function isTime(ms: number): boolean {
  return Number.isFinite(ms) && !Number.isNaN(new Date(ms).getTime());
}

/**
 * A `failed` delivery is read with a retry plan worked out again; the time it
 * comes to must be a date too (an attempt at the last date has no "10s later").
 */
function retryTimeIsDate(file: GrimoireFileItemInput): boolean {
  const delivery = file.delivery;
  if (!delivery || delivery.state !== 'failed') return true;
  const next = nextAutoRetryMs('auto', delivery.attempts, errorFromGrimoire(delivery.lastError).code, delivery.lastAttemptAt > 0 ? delivery.lastAttemptAt : 0);
  return next === null || isTime(next);
}

/** The last net: `corrupt`, with the error's name and a short part of its message. */
function unexpected(error: unknown): { ok: false; reason: 'corrupt'; message: string } {
  let detail = '';
  try {
    const name = error instanceof Error ? error.name : typeof error;
    const text = error instanceof Error ? error.message : '';
    const short = text.length > 120 ? `${text.slice(0, 120)}…` : text;
    detail = short ? ` (${name}: ${short})` : ` (${name})`;
  } catch {
    // An error whose name or message throws: say nothing more.
  }
  return { ok: false, reason: 'corrupt', message: `The inbox record could not be read.${detail}` };
}

/**
 * Reads an unknown payload; refuses what does not decode instead of guessing.
 * Never throws: anything unexpected while reading is `corrupt` too.
 */
export function decodeGrimoireFileItem(payload: unknown, options: FromGrimoireOptions = {}): Result<InboxRecord, 'corrupt'> {
  try {
    const parsed = GrimoireFileItemSchema.safeParse(payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { ok: false, reason: 'corrupt', message: `Inbox item field "${issue?.path.join('.') || 'payload'}" is missing or malformed.` };
    }
    if (!retryTimeIsDate(parsed.data)) {
      return { ok: false, reason: 'corrupt', message: 'Inbox item field "delivery.lastAttemptAt" gives a retry time that is no date.' };
    }
    return { ok: true, value: fromGrimoireFileItem(parsed.data, options) };
  } catch (error) {
    return unexpected(error);
  }
}

/**
 * Reads a whole file. A newer `schemaVersion` is `future`: listed, not acted on.
 * Never throws: anything unexpected while reading is `corrupt`.
 */
export function decodeGrimoireFile(file: unknown, options: Omit<FromGrimoireOptions, 'revision' | 'updatedAt'> = {}): Result<InboxRecord, 'corrupt' | 'future'> {
  try {
    const envelope = GrimoireFileEnvelopeSchema.safeParse(file);
    if (!envelope.success) return { ok: false, reason: 'corrupt', message: 'The inbox record envelope is malformed.' };
    if (envelope.data.schemaVersion > GRIMOIRE_FILE_SCHEMA_VERSION) {
      return { ok: false, reason: 'future', message: `Inbox record version ${envelope.data.schemaVersion} is newer than this build.` };
    }
    return decodeGrimoireFileItem(envelope.data.payload, {
      ...options,
      revision: envelope.data.revision,
      updatedAt: envelope.data.updatedAt,
    });
  } catch (error) {
    return unexpected(error);
  }
}

function ms(iso: string | null): number {
  return iso === null ? 0 : isoToMs(iso);
}

/**
 * The common shape as Grimoire writes it. What Grimoire has no field for is
 * left out: `statusReason`, ids of answers and deliveries, `retryPolicy`,
 * `nextRetryAt`; `withdrawnBy: 'system'` is written as `thread`.
 */
export function toGrimoireFileItem(record: InboxRecord): GrimoireFileItem {
  const { item, answer, delivery } = record;
  const ref = item.source.ref;
  const projectId = stringOrUndefined(ref['projectId']);
  const roleNotePath = stringOrUndefined(ref['roleNotePath']);
  const lastError = delivery ? errorToGrimoire(delivery.lastErrorCode, delivery.lastErrorMessage) : undefined;
  return {
    id: item.id,
    kind: item.type,
    status: item.status,
    title: item.title,
    question: item.question,
    ...(item.detail !== null ? { detail: item.detail } : {}),
    ...(item.options.length > 0
      ? {
        options: item.options.map(option => ({
          id: option.id,
          label: option.label,
          ...(option.description !== null ? { description: option.description } : {}),
          ...(option.style === 'primary' ? { recommended: true as const } : {}),
        })),
      }
      : {}),
    allowFreeform: item.allowFreeform,
    ...(item.links.length > 0 ? { links: item.links.map(linkToVaultPath) } : {}),
    ...(item.dueAt !== null ? { dueAt: item.dueAt } : {}),
    createdAt: isoToMs(item.createdAt),
    origin: {
      conversationId: stringOrUndefined(ref['conversationId']) ?? '',
      providerId: stringOrUndefined(ref['providerId']) ?? '',
      ...(projectId !== undefined ? { projectId } : {}),
      threadTitle: item.source.displayName,
      ...(roleNotePath !== undefined ? { roleNotePath } : {}),
      ...(item.source.parentRef !== null ? { parentConversationId: item.source.parentRef } : {}),
    },
    ...(answer
      ? {
        answer: {
          ...(answer.optionId !== null ? { optionId: answer.optionId } : {}),
          ...(answer.text !== null ? { text: answer.text } : {}),
          answeredAt: isoToMs(answer.answeredAt),
        },
      }
      : {}),
    ...(delivery
      ? {
        delivery: {
          state: delivery.state,
          attempts: delivery.attemptCount,
          lastAttemptAt: ms(delivery.lastAttemptAt),
          ...(lastError !== undefined ? { lastError } : {}),
          deliveredAt: ms(delivery.deliveredAt),
          ...(delivery.held && delivery.state === 'pending' ? { held: true as const } : {}),
        },
      }
      : {}),
    ...(item.withdrawnBy !== null
      ? { withdrawn: { at: ms(item.withdrawnAt ?? item.updatedAt), by: item.withdrawnBy === 'person' ? 'person' as const : 'thread' as const } }
      : {}),
    ...(item.clarifications.length > 0
      ? { clarifications: item.clarifications.map(entry => ({ by: entry.by, text: entry.text, at: isoToMs(entry.at) })) }
      : {}),
  };
}
