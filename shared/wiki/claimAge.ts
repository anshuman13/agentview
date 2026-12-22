// A claim retired by hand, or a live one on a page last dated (`at`) over 90 days ago, is old: it moves to the page's Older section and out of what Claude is given.
// A live claim a chat read (`used_at`) in the last 30 days is not old, however long ago it was dated.
// A memory, a claim without a page, never gets old by age: chats keep getting it, and the apps ask if it is still true.
export const RETIRE_AFTER = 90 * 86_400_000;
export const USED_WITHIN = 30 * 86_400_000;

type Aged = { state?: string | null; page_id?: string | null; at?: number | null; used_at?: number | null };

export const isOld = (f: Aged, now = Date.now()) =>
  f.state === 'retired' ||
  (f.state !== 'proposed' &&
    !!f.page_id &&
    f.at != null &&
    f.at > 0 &&
    now - f.at > RETIRE_AFTER &&
    !(f.used_at != null && f.used_at > 0 && now - f.used_at <= USED_WITHIN));
