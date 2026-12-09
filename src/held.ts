import type { InboxItem, InboxRecord } from './types.js';

/**
 * Held answers: saved by the person and not sent yet, so that a thread's
 * answers reach it as one message and wake it once. They leave when the
 * person sends them, or when the thread's last open item closes; never on
 * their own at start.
 *
 * The thread is `item.source.ref.conversationId`.
 */

/** The thread an item belongs to, or `null` when the asker gave none. */
export function threadOf(item: Pick<InboxItem, 'source'>): string | null {
  const id = item.source.ref['conversationId'];
  return typeof id === 'string' && id.length > 0 ? id : null;
}

export function isHeld(record: InboxRecord): boolean {
  return record.item.status !== 'open' && record.delivery?.state === 'pending' && record.delivery.held;
}

function heldSince(record: InboxRecord): string {
  return record.answer?.answeredAt ?? record.item.withdrawnAt ?? record.item.createdAt;
}

/** The thread's held answers, in the order the person gave them. */
export function heldRecords(records: readonly InboxRecord[], thread: string): InboxRecord[] {
  return records
    .filter(record => threadOf(record.item) === thread && isHeld(record))
    .sort((a, b) => Date.parse(heldSince(a)) - Date.parse(heldSince(b)));
}

/** Whether the thread still waits on the person for something it asked. */
export function threadHasOpenItems(records: readonly InboxRecord[], thread: string, excludingItemId?: string): boolean {
  return records.some(record => (
    record.item.status === 'open'
    && threadOf(record.item) === thread
    && record.item.id !== excludingItemId
  ));
}

/**
 * `closed` was just answered or dismissed. When it was the thread's last open
 * item, returns the thread's held answers (now including it) to send together
 * as one message; otherwise an empty list, and they keep waiting.
 */
export function heldToReleaseAfterClose(records: readonly InboxRecord[], closed: InboxRecord): InboxRecord[] {
  const thread = threadOf(closed.item);
  if (thread === null) return isHeld(closed) ? [closed] : [];
  const others = records.filter(record => record.item.id !== closed.item.id);
  if (threadHasOpenItems(others, thread)) return [];
  return heldRecords([...others, closed], thread);
}
