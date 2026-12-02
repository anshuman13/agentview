export const AUTO_DONE = 'auto-done';
export const KEEP_OPEN = 'keep-open';
export const KEEP_OPEN_DAYS = 14;

// Reopening (Not done) or restoring a task the done check closed swaps its auto-done tag for keep-open, so the check leaves it open for 14 days.
export function reopenPatch(tags: string | null | undefined, status: 'open' | 'suggested' = 'open'): { status: 'open' | 'suggested'; tags?: string } {
  const list = (tags ?? '').split(' ').filter(Boolean);
  if (!list.includes(AUTO_DONE)) return { status };
  return { status, tags: [...new Set(list.map((t) => (t === AUTO_DONE ? KEEP_OPEN : t)))].join(' ') };
}
