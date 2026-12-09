import { ASK_LIMITS, ASK_OPTION_IDS, type ItemType } from './constants.js';
import { isCalendarDate } from './ids.js';
import { isVaultRelativeLink } from './links.js';
import { shortenText } from './text.js';
import type { InboxOption, Result } from './types.js';

/**
 * The asking layer (inner limits): what a thread may ask a person through
 * `ask_human`. Grimoire's rules. A value that passes also fits the storage
 * limits (`CreateItemInputSchema`).
 */

/** What a thread passes to `ask_human`. Loosely typed: it comes from a model. */
export interface AskHumanArgs {
  readonly kind: string;
  readonly question: string;
  readonly detail?: string | undefined;
  readonly options?: readonly {
    readonly label: string;
    readonly description?: string | undefined;
    readonly recommended?: boolean | undefined;
  }[] | undefined;
  readonly allowFreeform?: boolean | undefined;
  /** Vault-relative paths, each with an optional `#heading`. */
  readonly links?: readonly string[] | undefined;
  /** `YYYY-MM-DD`, not in the past. */
  readonly due?: string | undefined;
  readonly title?: string | undefined;
}

/** The arguments as they will be stored. */
export interface ValidatedAsk {
  readonly type: ItemType;
  readonly title: string;
  readonly question: string;
  readonly detail: string | null;
  readonly options: readonly InboxOption[];
  readonly allowFreeform: boolean;
  /** Still vault paths: the caller knows the vault (`vaultPathToLink`). */
  readonly links: readonly string[];
  readonly dueAt: string | null;
}

/**
 * Whether a written answer is allowed when the asker did not say.
 * A decision: yes. A task: yes as well (wordstation's rule; Grimoire's old
 * default was no, which made a Grimoire task unanswerable in wordstation).
 */
export function defaultAllowFreeform(_type: ItemType): boolean {
  return true;
}

function invalid(message: string): Result<ValidatedAsk, 'invalid'> {
  return { ok: false, reason: 'invalid', message };
}

/**
 * Checks what a thread passed to `ask_human`, naming the field and the rule
 * when something is wrong.
 *
 * `today` is the person's local date, `YYYY-MM-DD`: a due date is a day on
 * their calendar, not an instant. A past due date is refused here only; the
 * storage layer takes any real date.
 */
export function validateAskHumanArgs(args: AskHumanArgs, today: string): Result<ValidatedAsk, 'invalid'> {
  const type = args.kind;
  if (type !== 'decision' && type !== 'task') {
    return invalid('`kind` must be "decision" or "task".');
  }

  const question = typeof args.question === 'string' ? args.question.trim() : '';
  if (question.length < 1 || question.length > ASK_LIMITS.question) {
    return invalid(`\`question\` must be 1–${ASK_LIMITS.question} characters.`);
  }

  let detail: string | null = null;
  if (args.detail !== undefined) {
    const trimmed = typeof args.detail === 'string' ? args.detail.trim() : '';
    if (trimmed.length > ASK_LIMITS.detail) {
      return invalid(`\`detail\` must be at most ${ASK_LIMITS.detail} characters.`);
    }
    detail = trimmed || null;
  }

  const allowFreeform = args.allowFreeform ?? defaultAllowFreeform(type);
  const rawOptions = args.options ?? [];
  const options: InboxOption[] = [];
  if (type === 'task') {
    if (rawOptions.length > 0) {
      return invalid('`options` are not allowed on a task: a task is marked done, not chosen.');
    }
  } else if (rawOptions.length > 0 || !allowFreeform) {
    if (rawOptions.length < ASK_LIMITS.minOptions || rawOptions.length > ASK_LIMITS.maxOptions) {
      return invalid(
        `\`options\` must have ${ASK_LIMITS.minOptions}–${ASK_LIMITS.maxOptions} entries for a decision, `
        + 'or none when `allowFreeform` is true.',
      );
    }
    if (rawOptions.filter(option => option.recommended === true).length > 1) {
      return invalid('At most one option may be `recommended`.');
    }
    for (const [index, option] of rawOptions.entries()) {
      const label = typeof option.label === 'string' ? option.label.trim() : '';
      if (label.length < 1 || label.length > ASK_LIMITS.optionLabel) {
        return invalid(`Each option \`label\` must be 1–${ASK_LIMITS.optionLabel} characters.`);
      }
      const description = typeof option.description === 'string' ? option.description.trim() : '';
      if (description.length > ASK_LIMITS.optionDescription) {
        return invalid(`Each option \`description\` must be at most ${ASK_LIMITS.optionDescription} characters.`);
      }
      options.push({
        id: ASK_OPTION_IDS[index]!,
        label,
        description: description || null,
        style: option.recommended === true ? 'primary' : null,
      });
    }
  }

  const links: string[] = [];
  if (args.links !== undefined && args.links.length > 0) {
    if (args.links.length > ASK_LIMITS.links) {
      return invalid(`\`links\` may hold at most ${ASK_LIMITS.links} vault paths.`);
    }
    for (const link of args.links) {
      const trimmed = typeof link === 'string' ? link.trim() : '';
      if (!isVaultRelativeLink(trimmed)) {
        return invalid('`links` must be vault-relative paths, optionally with `#heading`; no absolute paths or `..`.');
      }
      links.push(trimmed);
    }
  }

  let dueAt: string | null = null;
  if (typeof args.due === 'string' && args.due.trim() !== '') {
    const due = args.due.trim();
    if (!isCalendarDate(due)) {
      return invalid('`due` must be a date written YYYY-MM-DD.');
    }
    if (due < today) {
      return invalid(`\`due\` is in the past (today is ${today}).`);
    }
    dueAt = due;
  }

  const title = shortenText(args.title?.trim() || question, ASK_LIMITS.title);

  return {
    ok: true,
    value: { type, title, question, detail, options, allowFreeform, links, dueAt },
  };
}
