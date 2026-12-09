/**
 * Ids and times without Node or the clock: the caller passes the time and the
 * random bytes, so the rules stay pure and testable.
 */

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Returns `length` random bytes, e.g. `n => crypto.getRandomValues(new Uint8Array(n))`. */
export type RandomBytes = (length: number) => Uint8Array;

/** A ULID for `nowMs`. Monotonicity within one millisecond is the caller's concern. */
export function createUlid(nowMs: number, randomBytes: RandomBytes): string {
  if (!Number.isInteger(nowMs) || nowMs < 0 || nowMs > 2 ** 48 - 1) {
    throw new RangeError('ULID time must be an integer between 0 and 2^48-1.');
  }
  const bytes = randomBytes(10);
  if (bytes.length < 10) throw new RangeError('ULID needs 10 random bytes.');
  let time = '';
  let value = nowMs;
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[value % 32]! + time;
    value = Math.floor(value / 32);
  }
  let random = '';
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < 10; i++) {
    buffer = ((buffer << 8) | bytes[i]!) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      random += CROCKFORD[(buffer >>> bits) & 31]!;
    }
  }
  return time + random;
}

/** `prefix_<ULID>`, as wordstation names its ids (`itm_…`). */
export function createPrefixedId(prefix: string, nowMs: number, randomBytes: RandomBytes): string {
  return `${prefix}_${createUlid(nowMs, randomBytes)}`;
}

export function isUlid(value: string): boolean {
  return ULID_PATTERN.test(value);
}

export function isIsoUtc(value: string): boolean {
  return ISO_UTC_PATTERN.test(value) && !Number.isNaN(Date.parse(value));
}

/** Epoch milliseconds to the ISO form the common shape stores. */
export function msToIso(ms: number): string {
  return new Date(ms).toISOString();
}

/** ISO time to epoch milliseconds; `NaN` when it is not a time. */
export function isoToMs(iso: string): number {
  return Date.parse(iso);
}

/** Whether `value` is `YYYY-MM-DD` and that day exists (2026-02-31 does not). */
export function isCalendarDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
