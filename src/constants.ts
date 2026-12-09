/**
 * Enumerations and limits shared by every inbox implementation.
 *
 * Names follow wordstation (snake_case codes, `source` for the asker), the
 * common shape decided for the shared module. Grimoire's file names are
 * reached through `convert/grimoireFile`.
 */

/** `decision`: the person chooses or writes an answer. `task`: the person does something. */
export const ITEM_TYPES = ['decision', 'task'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

/** `answered`, `withdrawn` and `orphaned` are terminal for the item. */
export const ITEM_STATUSES = ['open', 'answered', 'withdrawn', 'orphaned'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** Who withdrew an item. Grimoire's `thread` is `source` here. */
export const WITHDRAWN_BY_VALUES = ['source', 'person', 'system'] as const;
export type WithdrawnBy = (typeof WITHDRAWN_BY_VALUES)[number];

export const DELIVERY_STATES = ['pending', 'delivering', 'delivered', 'failed', 'skipped'] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

/** What a delivery carries back: an answer, or the person's "not needed". */
export const DELIVERY_TRIGGER_KINDS = ['answer', 'person_dismiss'] as const;
export type DeliveryTriggerKind = (typeof DELIVERY_TRIGGER_KINDS)[number];

/** `auto`: the rules retry on their own. `manual_only`: only a person sends again. */
export const RETRY_POLICIES = ['auto', 'manual_only'] as const;
export type RetryPolicy = (typeof RETRY_POLICIES)[number];

export const IDEMPOTENCY_GUARANTEES = ['guaranteed', 'best-effort', 'none'] as const;
export type IdempotencyGuarantee = (typeof IDEMPOTENCY_GUARANTEES)[number];

export const OPTION_STYLES = ['default', 'primary', 'danger'] as const;
export type OptionStyle = (typeof OPTION_STYLES)[number];

export const LINK_KINDS = ['url', 'obsidian-note'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export const CLARIFICATION_AUTHORS = ['person', 'thread'] as const;
export type ClarificationAuthor = (typeof CLARIFICATION_AUTHORS)[number];

/**
 * Delivery failure codes known to the shared rules. Any other non-empty code
 * is accepted and treated as retryable; these are the ones with a meaning.
 */
export const DELIVERY_ERROR_CODES = [
  'unreadable',
  'provider_disabled',
  'session_waiting_input',
  'auth_error',
  'non_retryable',
  'transport_error',
  'delivery_interrupted_unknown_outcome',
  'lease_expired',
  'target_closed',
  'not_taken',
  'no_tab',
  'not_bound',
  'no_input',
  'legacy_text',
] as const;
export type KnownDeliveryErrorCode = (typeof DELIVERY_ERROR_CODES)[number];

/** A failure with one of these waits for a person; it is never retried on its own. */
export const HUMAN_INTERVENTION_ERROR_CODES: ReadonlySet<string> = new Set([
  'unreadable',
  'provider_disabled',
  'session_waiting_input',
  'auth_error',
  'non_retryable',
]);

/** Seconds before the next automatic attempt, by attempts made so far: 10s → 30s → 2m → 10m. */
export const AUTO_RETRY_BACKOFF_SECONDS: readonly number[] = [10, 30, 120, 600];
/** After this many attempts an `auto` delivery waits for a person. */
export const AUTO_RETRY_MAX_ATTEMPTS = 5;

/**
 * What may be stored at all (the outer layer; wordstation's values). Anything
 * a caller writes must fit these.
 */
export const STORAGE_LIMITS = {
  title: 120,
  question: 4000,
  detail: 32000,
  options: 20,
  optionId: 100,
  optionLabel: 300,
  optionDescription: 1000,
  links: 20,
  linkLabel: 200,
  linkHref: 2000,
  linkVault: 200,
  linkFile: 1000,
  linkHeading: 500,
  sourceSystem: 100,
  sourceKey: 500,
  sourceDisplayName: 200,
  sourceParentRef: 500,
  answerText: 32000,
  clarification: 2000,
  clarifications: 20,
  errorCode: 100,
  errorMessage: 2000,
} as const;

/**
 * What a thread may ask a person through `ask_human` (the inner layer;
 * Grimoire's values). Everything that passes these also fits `STORAGE_LIMITS`.
 */
export const ASK_LIMITS = {
  question: 300,
  detail: 2000,
  minOptions: 2,
  maxOptions: 6,
  optionLabel: 80,
  optionDescription: 300,
  links: 8,
  /** Row label; a longer one is shortened, not refused. */
  title: 80,
  /** One question or explanation about an open item. */
  clarification: 2000,
  /** Questions and explanations on one item, together. */
  clarifications: 20,
  openPerThread: 10,
  openTotal: 50,
} as const;

/** Option ids `ask_human` assigns, in order. */
export const ASK_OPTION_IDS = 'abcdefghijklmnopqrstuvwxyz';
