export const AUTO_DONE = 'auto-done';
export const KEEP_OPEN = 'keep-open';
export const KEEP_OPEN_DAYS = 14;
// The done check closed a meeting action nobody took: it stays out of Done today and the brief, and Restore puts it back to unassigned.
export const WAS_UNASSIGNED = 'was-unassigned';

export const isAutoDone = (tags: string | null | undefined) => (tags ?? '').split(' ').includes(AUTO_DONE);
export const wasUnassigned = (tags: string | null | undefined) => (tags ?? '').split(' ').includes(WAS_UNASSIGNED);

const noteParts = (line: string) => {
  const m = line.match(/^(.*?)\s*(https?:\/\/\S+)$/);
  return { reason: m ? m[1] : line, url: m ? m[2] : null };
};

const CLOSED_LINE = 'Closed by the done check: ';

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
  return { label: 'Closed by Mordin', ...noteParts(line) };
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
