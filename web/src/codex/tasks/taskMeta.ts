import { isRepeat } from '../data/tasks/recur';
import type { ItemRow } from '../data/sync';
import { firstLine } from '../../ui/util';
import { checkItems } from './editor/taskChecklist';
import { closedByCodex, maybeDone } from '../../../../shared/autoDone';
import { taskOrigin } from '../../../../shared/taskOrigin';
import { useAssistantTable } from '../data';
import { live, type Meeting } from '../data/wiki/wiki';
import { meetingTitle, shownTitle } from '../../../../shared/util';

type Titles = (key: string) => string | null | undefined;
const titleCache = new WeakMap<Meeting[], Titles>();

// Live meeting titles by profile:id, built once per meetings snapshot and shared by every row.
export function meetingTitles(meetings: Meeting[]): Titles {
  let t = titleCache.get(meetings);
  if (!t) {
    const byKey = new Map(live(meetings).map((m) => [`${m.profile}:${m.id}`, meetingTitle(m)]));
    titleCache.set(meetings, (t = (k) => byKey.get(k)));
  }
  return t;
}

// The title a task row shows (shared/util.ts shownTitle).
export const taskTitle = (row: ItemRow) => shownTitle(row);

export const useMeetingTitles = () => meetingTitles(useAssistantTable('meetings'));

// The meta of a task row after the due text: Repeats, the checklist count ("- [x] done" lines in the notes), or High or Medium on an open row; and a note's first line as its preview, when it has no checklist, no people and is not a bare URL. Shared with the phone (shared/fixtures/task-meta.json).
// origin: where an open task came from (shared/taskOrigin.ts), when titles is given.
export function taskMetaParts(row: ItemRow, titles?: Titles) {
  const isDone = row.status === 'done';
  const checks = checkItems(row.text);
  const first = isRepeat(row.text) ? '' : firstLine(row.text);
  const extra = isRepeat(row.text) ? 'Repeats' : checks.length > 0 ? `${checks.filter((c) => c.done).length}/${checks.length}` : !isDone && row.priority === 3 ? 'High' : !isDone && row.priority === 2 ? 'Medium' : '';
  const preview = row.status === 'note' && !checks.length && !row.people?.trim() && !/^https?:\/\/\S+$/.test(first) ? first : '';
  const origin = titles && (row.status === 'open' || row.status === 'suggested') ? taskOrigin({ meeting: row.meeting_id ? `${row.profile}:${row.meeting_id}` : null, source: row.source, people: row.people }, titles) : '';
  return { extra, preview, origin };
}

// A done task the done check closed: "Closed by Codex · <reason>" and the evidence link, for its row in Done and its page.
// An open one whose done verdict the evidence rule turned down: "Maybe done · <reason>" and the link.
export function closedMeta(row: ItemRow): { text: string; url: string | null } | null {
  const c = row.status === 'done' || row.status === 'dismissed' ? closedByCodex(row.tags, row.text) : maybeDone(row.tags, row.text);
  return c ? { text: c.reason ? `${c.label} · ${c.reason}` : c.label, url: c.url } : null;
}
