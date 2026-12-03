export const AUTO_DONE = 'auto-done';
export const KEEP_OPEN = 'keep-open';
export const KEEP_OPEN_DAYS = 14;
// The done check closed a meeting action nobody took: it stays out of Done today and the brief, and Restore puts it back to unassigned.
export const WAS_UNASSIGNED = 'was-unassigned';

// Reopening (Not done) or restoring a task the done check closed swaps its auto-done tag for keep-open, so the check leaves it open for 14 days.
export function reopenPatch(tags: string | null | undefined, status: 'open' | 'suggested' = 'open'): { status: 'open' | 'suggested' | 'unassigned'; tags?: string } {
  const list = (tags ?? '').split(' ').filter(Boolean);
  if (!list.includes(AUTO_DONE)) return { status };
  const back = status === 'suggested' && list.includes(WAS_UNASSIGNED);
  return { status: back ? 'unassigned' : status, tags: [...new Set(list.filter((t) => t !== WAS_UNASSIGNED).map((t) => (t === AUTO_DONE ? KEEP_OPEN : t)))].join(' ') };
}

// The Restore toast names where the row went: back to the meeting's Unassigned list or to review.
export const restoreToast = (status: string) => (status === 'unassigned' ? 'Back to unassigned' : 'Back to review');

export const isAutoDone = (tags: string | null | undefined) => (tags ?? '').split(' ').includes(AUTO_DONE);
export const wasUnassigned = (tags: string | null | undefined) => (tags ?? '').split(' ').includes(WAS_UNASSIGNED);

const CLOSED_LINE = 'Closed by the done check: ';

// A task the done check closed reads "Closed by Codex" with the reason and evidence link from the note closeTask wrote.
export function closedByCodex(tags: string | null | undefined, text: string | null | undefined): { label: string; reason: string; url: string | null } | null {
  if (!isAutoDone(tags)) return null;
  const line = (text ?? '').split('\n').reverse().find((l) => l.startsWith(CLOSED_LINE))?.slice(CLOSED_LINE.length).trim() ?? '';
  const m = line.match(/^(.*?)\s*(https?:\/\/\S+)$/);
  return { label: 'Closed by Codex', reason: m ? m[1] : line, url: m ? m[2] : null };
}
