import { z } from 'zod';

import {
  CLARIFICATION_AUTHORS,
  DELIVERY_STATES,
  DELIVERY_TRIGGER_KINDS,
  IDEMPOTENCY_GUARANTEES,
  ITEM_STATUSES,
  ITEM_TYPES,
  LINK_KINDS,
  OPTION_STYLES,
  RETRY_POLICIES,
  STORAGE_LIMITS as L,
  WITHDRAWN_BY_VALUES,
} from './constants.js';
import { isCalendarDate } from './ids.js';

/**
 * The storage layer (outer limits). Strict: an unknown field is refused. For
 * reading Grimoire's files, which must tolerate unknown and older fields, use
 * `GrimoireFileItemSchema` in `convert/grimoireFile`.
 */

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export const IsoUtcSchema = z
  .string()
  .regex(ISO_UTC, 'Must be an ISO 8601 UTC time ending with Z')
  .refine(value => !Number.isNaN(Date.parse(value)), 'Must be a real time');

/** `YYYY-MM-DD` on the calendar. Whether it may be in the past is the asking layer's rule. */
export const CalendarDateSchema = z
  .string()
  .refine(isCalendarDate, 'Must be a real date written YYYY-MM-DD');

export const InboxOptionSchema = z
  .object({
    id: z.string().min(1).max(L.optionId),
    label: z.string().min(1).max(L.optionLabel),
    description: z.string().max(L.optionDescription).nullable(),
    style: z.enum(OPTION_STYLES).nullable(),
  })
  .strict();

export const InboxLinkSchema = z
  .object({
    kind: z.enum(LINK_KINDS),
    label: z.string().min(1).max(L.linkLabel),
    href: z.string().min(1).max(L.linkHref),
    vault: z.string().min(1).max(L.linkVault).nullable(),
    file: z.string().min(1).max(L.linkFile).nullable(),
    heading: z.string().min(1).max(L.linkHeading).nullable(),
  })
  .strict();

export const ItemSourceSchema = z
  .object({
    system: z.string().min(1).max(L.sourceSystem),
    key: z.string().min(1).max(L.sourceKey),
    ref: z.record(z.string(), z.unknown()),
    displayName: z.string().min(1).max(L.sourceDisplayName),
    parentRef: z.string().min(1).max(L.sourceParentRef).nullable(),
  })
  .strict();

export const DeliveryTargetSchema = z
  .object({
    mode: z.enum(['adapter', 'none']),
    adapter: z.string().min(1).max(100).nullable(),
    target: z.record(z.string(), z.unknown()).nullable(),
    idempotencyGuarantee: z.enum(IDEMPOTENCY_GUARANTEES),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.mode === 'adapter' && !value.adapter) {
      ctx.addIssue({ code: 'custom', path: ['adapter'], message: 'adapter is required when mode is "adapter"' });
    }
  });

export const ClarificationSchema = z
  .object({
    by: z.enum(CLARIFICATION_AUTHORS),
    text: z.string().min(1).max(L.clarification),
    at: IsoUtcSchema,
  })
  .strict();

function uniqueOptionIds(options: readonly { id: string }[], ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  options.forEach((option, index) => {
    if (seen.has(option.id)) {
      ctx.addIssue({ code: 'custom', path: ['options', index, 'id'], message: `Duplicate option id: ${option.id}` });
    }
    seen.add(option.id);
  });
}

export const InboxItemSchema = z
  .object({
    id: z.string().min(1).max(200),
    type: z.enum(ITEM_TYPES),
    status: z.enum(ITEM_STATUSES),
    title: z.string().min(1).max(L.title),
    question: z.string().min(1).max(L.question),
    detail: z.string().max(L.detail).nullable(),
    options: z.array(InboxOptionSchema).max(L.options),
    allowFreeform: z.boolean(),
    links: z.array(InboxLinkSchema).max(L.links),
    dueAt: CalendarDateSchema.nullable(),
    source: ItemSourceSchema,
    deliverTo: DeliveryTargetSchema,
    withdrawnBy: z.enum(WITHDRAWN_BY_VALUES).nullable(),
    withdrawnAt: IsoUtcSchema.nullable(),
    statusReason: z.string().max(500).nullable(),
    clarifications: z.array(ClarificationSchema).max(L.clarifications),
    revision: z.number().int().nonnegative(),
    createdAt: IsoUtcSchema,
    updatedAt: IsoUtcSchema,
  })
  .strict()
  .superRefine((item, ctx) => {
    uniqueOptionIds(item.options, ctx);
    if ((item.status === 'withdrawn') !== (item.withdrawnBy !== null)) {
      ctx.addIssue({ code: 'custom', path: ['withdrawnBy'], message: 'withdrawnBy is set exactly when status is "withdrawn"' });
    }
  });

export const InboxAnswerSchema = z
  .object({
    id: z.string().min(1).max(200).nullable(),
    optionId: z.string().min(1).max(L.optionId).nullable(),
    text: z.string().min(1).max(L.answerText).nullable(),
    answeredAt: IsoUtcSchema,
  })
  .strict();

export const InboxDeliverySchema = z
  .object({
    id: z.string().min(1).max(200).nullable(),
    triggerKind: z.enum(DELIVERY_TRIGGER_KINDS),
    state: z.enum(DELIVERY_STATES),
    retryPolicy: z.enum(RETRY_POLICIES),
    held: z.boolean(),
    waitsForPerson: z.boolean(),
    attemptCount: z.number().int().nonnegative(),
    lastAttemptAt: IsoUtcSchema.nullable(),
    nextRetryAt: IsoUtcSchema.nullable(),
    lastErrorCode: z.string().min(1).max(L.errorCode).nullable(),
    lastErrorMessage: z.string().max(L.errorMessage).nullable(),
    deliveredAt: IsoUtcSchema.nullable(),
  })
  .strict()
  .superRefine((delivery, ctx) => {
    if (delivery.held && delivery.state !== 'pending') {
      ctx.addIssue({ code: 'custom', path: ['held'], message: 'Only a pending delivery is held' });
    }
  });

export const InboxRecordSchema = z
  .object({
    item: InboxItemSchema,
    answer: InboxAnswerSchema.nullable(),
    delivery: InboxDeliverySchema.nullable(),
  })
  .strict();

/**
 * What a writer may send to create an item (storage limits). `ask_human`
 * checks its own, narrower limits first (`validateAskHumanArgs`).
 */
export const CreateItemInputSchema = z
  .object({
    type: z.enum(ITEM_TYPES),
    title: z.string().min(1).max(L.title).optional(),
    question: z.string().min(1).max(L.question),
    detail: z.string().max(L.detail).nullable().optional(),
    options: z.array(InboxOptionSchema).max(L.options).optional(),
    allowFreeform: z.boolean().optional(),
    links: z.array(InboxLinkSchema).max(L.links).optional(),
    dueAt: CalendarDateSchema.nullable().optional(),
    source: ItemSourceSchema,
    deliverTo: DeliveryTargetSchema,
  })
  .strict()
  .superRefine((input, ctx) => uniqueOptionIds(input.options ?? [], ctx));

export type CreateItemInput = z.infer<typeof CreateItemInputSchema>;

/** The shape of an answer as sent; `validateAnswer` applies the item's rules. */
export const AnswerInputSchema = z
  .object({
    optionId: z.string().min(1).max(L.optionId).nullable().optional(),
    text: z.string().max(L.answerText).nullable().optional(),
  })
  .strict();

export type AnswerInput = z.infer<typeof AnswerInputSchema>;
