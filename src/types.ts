import type {
  ClarificationAuthor,
  DeliveryState,
  DeliveryTriggerKind,
  IdempotencyGuarantee,
  ItemStatus,
  ItemType,
  LinkKind,
  OptionStyle,
  RetryPolicy,
  WithdrawnBy,
} from './constants.js';

/**
 * The common shape. Times are ISO 8601 UTC strings (`…Z`), new ids are ULIDs,
 * and a value that is not there is `null` (lists are empty), never omitted.
 *
 * One record holds the item, its latest answer and its latest delivery. An
 * implementation that keeps more (wordstation keeps every answer and every
 * delivery) passes the latest one.
 */

export interface InboxOption {
  /** Unique within the item, 1–100 characters. `ask_human` assigns `a`, `b`, … */
  readonly id: string;
  readonly label: string;
  readonly description: string | null;
  /** `primary` is the recommended option (Grimoire's `recommended: true`). */
  readonly style: OptionStyle | null;
}

export interface InboxLink {
  readonly kind: LinkKind;
  readonly label: string;
  readonly href: string;
  readonly vault: string | null;
  /** Vault-relative path, for `obsidian-note`. */
  readonly file: string | null;
  readonly heading: string | null;
}

/** Who asked, and where to find them again. */
export interface ItemSource {
  /** e.g. `grimoire`. */
  readonly system: string;
  /** Stable key of the asker's request; one per (system, key). */
  readonly key: string;
  /**
   * Opaque to the rules except `conversationId` (a string), which names the
   * thread for `held`, duplicates and per-thread limits.
   */
  readonly ref: Readonly<Record<string, unknown>>;
  /** A snapshot, so a row can be drawn without the thread. */
  readonly displayName: string;
  /** The thread that started the asker, when one did. */
  readonly parentRef: string | null;
}

export interface DeliveryTarget {
  /** `none`: nothing is sent back; an answer is only recorded. */
  readonly mode: 'adapter' | 'none';
  readonly adapter: string | null;
  readonly target: Readonly<Record<string, unknown>> | null;
  readonly idempotencyGuarantee: IdempotencyGuarantee;
}

/** One turn of a talk about an open item, before it is answered. */
export interface Clarification {
  readonly by: ClarificationAuthor;
  readonly text: string;
  readonly at: string;
}

export interface InboxItem {
  readonly id: string;
  readonly type: ItemType;
  readonly status: ItemStatus;
  readonly title: string;
  readonly question: string;
  /** Markdown. */
  readonly detail: string | null;
  readonly options: readonly InboxOption[];
  readonly allowFreeform: boolean;
  readonly links: readonly InboxLink[];
  /** `YYYY-MM-DD`, a day on the person's calendar. */
  readonly dueAt: string | null;
  readonly source: ItemSource;
  readonly deliverTo: DeliveryTarget;
  readonly withdrawnBy: WithdrawnBy | null;
  readonly withdrawnAt: string | null;
  /** Free text or a short code, e.g. `target_missing`. */
  readonly statusReason: string | null;
  readonly clarifications: readonly Clarification[];
  /** Goes up by one on every change the rules make. */
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface InboxAnswer {
  /** `null` where the store keeps one answer per item (Grimoire). */
  readonly id: string | null;
  readonly optionId: string | null;
  /** Trimmed; never empty. */
  readonly text: string | null;
  readonly answeredAt: string;
}

export interface InboxDelivery {
  /** `null` where the store keeps one delivery per item (Grimoire). */
  readonly id: string | null;
  readonly triggerKind: DeliveryTriggerKind;
  readonly state: DeliveryState;
  readonly retryPolicy: RetryPolicy;
  /**
   * Saved by the person and not sent yet: a pending delivery that waits for
   * *Send*, or for the thread's last open item to close (see `held.ts`).
   */
  readonly held: boolean;
  /** Failed, and only a person sends it again. */
  readonly waitsForPerson: boolean;
  readonly attemptCount: number;
  readonly lastAttemptAt: string | null;
  /** When an `auto` failure may be tried again. */
  readonly nextRetryAt: string | null;
  readonly lastErrorCode: string | null;
  readonly lastErrorMessage: string | null;
  readonly deliveredAt: string | null;
}

export interface InboxRecord {
  readonly item: InboxItem;
  readonly answer: InboxAnswer | null;
  readonly delivery: InboxDelivery | null;
}

/** A refusal the rules give instead of a changed record. */
export interface Refusal<Reason extends string = string> {
  readonly ok: false;
  readonly reason: Reason;
  readonly message: string;
}

export type Result<T, Reason extends string = string> =
  | { readonly ok: true; readonly value: T }
  | Refusal<Reason>;
