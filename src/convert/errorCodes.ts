/**
 * Grimoire's delivery error codes (kebab-case, written in its files) and the
 * common codes (snake_case, wordstation's). Every Grimoire code has its own
 * common code, so a round trip keeps it.
 */
export const GRIMOIRE_TO_COMMON_ERROR: Readonly<Record<string, string>> = {
  'closed': 'target_closed',
  'not-taken': 'not_taken',
  'no-tab': 'no_tab',
  'not-bound': 'not_bound',
  'no-input': 'no_input',
  'provider-off': 'provider_disabled',
  'send-failed': 'transport_error',
  'unreadable': 'unreadable',
  'interrupted': 'delivery_interrupted_unknown_outcome',
};

export const COMMON_TO_GRIMOIRE_ERROR: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(GRIMOIRE_TO_COMMON_ERROR).map(([grimoire, common]) => [common, grimoire]),
);

/*
 * Lookups by text from outside go through these maps, never `in` or
 * `table[text]`: a name an object inherits (`constructor`, `toString`,
 * `__proto__`, ...) would otherwise come back as a function or an object.
 */
const GRIMOIRE_TO_COMMON = new Map<string, string>(Object.entries(GRIMOIRE_TO_COMMON_ERROR));
const COMMON_TO_GRIMOIRE = new Map<string, string>(Object.entries(COMMON_TO_GRIMOIRE_ERROR));

/** Sentences Grimoire wrote before it wrote codes; read as the code they stand for. */
const GRIMOIRE_LEGACY_SENTENCES: readonly (readonly [string, string])[] = [
  ['The tab was closed before the answer went in.', 'closed'],
  ['The thread did not take the message.', 'not-taken'],
  ['The conversation could not be opened in a tab.', 'no-tab'],
  ['The conversation could not be loaded into its tab.', 'not-bound'],
  ['The tab cannot take messages.', 'no-input'],
  ['A send was cut off by a restart, and the conversation could not be read', 'unreadable'],
  ['Interrupted by a restart.', 'interrupted'],
];

/** The Grimoire code a recorded `lastError` stands for, or `null` for text it does not know. */
export function grimoireErrorCode(lastError: string): string | null {
  if (GRIMOIRE_TO_COMMON.has(lastError)) return lastError;
  for (const [sentence, code] of GRIMOIRE_LEGACY_SENTENCES) {
    if (lastError.startsWith(sentence)) return code;
  }
  if (lastError.endsWith(' is turned off in settings.')) return 'provider-off';
  return null;
}

/** A Grimoire `lastError` as a common code and message. Unknown text is kept as `legacy_text`. */
export function errorFromGrimoire(lastError: string | undefined): { code: string | null; message: string | null } {
  if (lastError === undefined || lastError === '') return { code: null, message: null };
  const code = grimoireErrorCode(lastError);
  const common = code === null ? undefined : GRIMOIRE_TO_COMMON.get(code);
  if (common !== undefined) return { code: common, message: null };
  return { code: 'legacy_text', message: lastError };
}

/** The other way. A common code Grimoire has no name for is written as it is. */
export function errorToGrimoire(code: string | null, message: string | null): string | undefined {
  if (code === null) return undefined;
  if (code === 'legacy_text') return message ?? undefined;
  return COMMON_TO_GRIMOIRE.get(code) ?? code;
}
