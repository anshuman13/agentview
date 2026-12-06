export const AUTO_DONE = 'auto-done';
export const KEEP_OPEN = 'keep-open';
export const KEEP_OPEN_DAYS = 14;
// The done check closed a meeting action nobody took: it stays out of Done today and the brief, and Restore puts it back to unassigned.
export const WAS_UNASSIGNED = 'was-unassigned';

// Reopening (Not done) or restoring a task the done check closed swaps its auto-done tag for keep-open, so the check leaves it open for 14 days.
export function reopenPatch(
  tags: string | null | undefined,
  status: 'open' | 'suggested' = 'open',
): { status: 'open' | 'suggested' | 'unassigned'; tags?: string } {
  const list = (tags ?? '').split(' ').filter(Boolean);
  if (!list.includes(AUTO_DONE)) return { status };
  const back = status === 'suggested' && list.includes(WAS_UNASSIGNED);
  return {
    status: back ? 'unassigned' : status,
    tags: [
      ...new Set(
        list.filter((t) => t !== WAS_UNASSIGNED && t !== 'aged-out').map((t) => (t === AUTO_DONE ? KEEP_OPEN : t)),
      ),
    ].join(' '),
  };
}

// The Restore toast names where the row went: back to the meeting's Unassigned list or to review.
export const restoreToast = (status: string) => (status === 'unassigned' ? 'Back to unassigned' : 'Back to review');

export const isAutoDone = (tags: string | null | undefined) => (tags ?? '').split(' ').includes(AUTO_DONE);
export const wasUnassigned = (tags: string | null | undefined) => (tags ?? '').split(' ').includes(WAS_UNASSIGNED);

const noteParts = (line: string) => {
  const m = line.match(/^(.*?)\s*(https?:\/\/\S+)$/);
  return { reason: m ? m[1] : line, url: m ? m[2] : null };
};

const CLOSED_LINE = 'Closed by the done check: ';

// A task the done check closed reads "Closed by Codex" with the reason and evidence link from the note closeTask wrote.
export function closedByCodex(
  tags: string | null | undefined,
  text: string | null | undefined,
): { label: string; reason: string; url: string | null } | null {
  if (!isAutoDone(tags)) return null;
  const line =
    (text ?? '')
      .split('\n')
      .reverse()
      .find((l) => l.startsWith(CLOSED_LINE))
      ?.slice(CLOSED_LINE.length)
      .trim() ?? '';
  return { label: 'Closed by Codex', ...noteParts(line) };
}

// A done verdict the evidence rule turned down tags the task maybe-done and keeps one "Maybe done: <reason> <url>" line in its text.
export const MAYBE_DONE = 'maybe-done';
const MAYBE_LINE = 'Maybe done: ';

export function maybeDone(
  tags: string | null | undefined,
  text: string | null | undefined,
): { label: string; reason: string; url: string | null } | null {
  if (!(tags ?? '').split(' ').includes(MAYBE_DONE)) return null;
  const line =
    (text ?? '')
      .split('\n')
      .reverse()
      .find((l) => l.startsWith(MAYBE_LINE))
      ?.slice(MAYBE_LINE.length)
      .trim() ?? '';
  return { label: 'Maybe done', ...noteParts(line) };
}

// The tags and text with the Maybe done tag and line set to note, or both dropped when note is null.
export function maybeDonePatch(
  tags: string | null | undefined,
  text: string | null | undefined,
  note: { reason: string; url: string } | null,
): { tags: string; text: string } {
  const list = (tags ?? '').split(' ').filter((t) => t && t !== MAYBE_DONE);
  const body = (text ?? '')
    .split('\n')
    .filter((l) => !l.startsWith(MAYBE_LINE))
    .join('\n')
    .trim();
  if (!note) return { tags: list.join(' '), text: body };
  const line = `${MAYBE_LINE}${note.reason} ${note.url}`.trim();
  return { tags: [...list, MAYBE_DONE].join(' '), text: body ? `${body}\n\n${line}` : line };
}

// "Not done" on a Maybe done task drops the tag and line and adds keep-open, so the done check leaves it open for 14 days.
export function notDonePatch(
  tags: string | null | undefined,
  text: string | null | undefined,
): { tags: string; text: string } {
  const next = maybeDonePatch(tags, text, null);
  return { tags: [...new Set([...next.tags.split(' ').filter(Boolean), KEEP_OPEN])].join(' '), text: next.text };
}
