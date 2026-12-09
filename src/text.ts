/** The same question asked twice reads the same here: width, case and white space do not count. */
export function normalizeQuestion(question: string): string {
  return question.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** White space collapsed; a longer text is cut and ends with `…`, so the cut shows. */
export function shortenText(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}
