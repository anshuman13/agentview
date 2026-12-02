export const AUTO_DONE = 'auto-done';
export const KEEP_OPEN = 'keep-open';
export const KEEP_OPEN_DAYS = 14;

// Reopening (Not done) or restoring a task the done check closed swaps its auto-done tag for keep-open, so the check leaves it open for 14 days.
export function reopenPatch(tags: string | null | undefined, status: 'open' | 'suggested' = 'open'): { status: 'open' | 'suggested'; tags?: string } {
  const list = (tags ?? '').split(' ').filter(Boolean);
  if (!list.includes(AUTO_DONE)) return { status };
  return { status, tags: [...new Set(list.map((t) => (t === AUTO_DONE ? KEEP_OPEN : t)))].join(' ') };
}

export const isAutoDone = (tags: string | null | undefined) => (tags ?? '').split(' ').includes(AUTO_DONE);

const CLOSED_LINE = 'Closed by the done check: ';

// A task the done check closed reads "Closed by Codex" with the reason and evidence link from the note closeTask wrote.
export function closedByCodex(tags: string | null | undefined, text: string | null | undefined): { label: string; reason: string; url: string | null } | null {
  if (!isAutoDone(tags)) return null;
  const line = (text ?? '').split('\n').reverse().find((l) => l.startsWith(CLOSED_LINE))?.slice(CLOSED_LINE.length).trim() ?? '';
  const m = line.match(/^(.*?)\s*(https?:\/\/\S+)$/);
  return { label: 'Closed by Codex', reason: m ? m[1] : line, url: m ? m[2] : null };
}
