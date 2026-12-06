import { isRepeat } from './data/recur';
import type { ItemRow } from '../data/sync';
import { firstLine } from '../../ui/util';
import { checkItems } from './editor/taskChecklist';
import { closedByCodex, maybeDone } from '../../../../shared/build/autoDone';
import { taskOrigin } from '../../../../shared/tasks/taskOrigin';
import { useAssistantTable } from '../data';
import { live, type Meeting } from '../wiki/data/wiki';
import { meetingTitle, shownTitle } from '../../../../shared/util';
import { hasTime } from '../../../../shared/workspace/overview';
import { atTime, nextNine } from './data/engine';
import { clock, EVENING, MORNING, when } from './week/time';
import { lateDays } from './TaskMenu';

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
// origin: where an open task came from (shared/tasks/taskOrigin.ts), when titles is given.
export function taskMetaParts(row: ItemRow, titles?: Titles) {
  const isDone = row.status === 'done';
  const checks = checkItems(row.text);
  const first = isRepeat(row.text) ? '' : firstLine(row.text);
  const extra = isRepeat(row.text)
    ? 'Repeats'
    : checks.length > 0
      ? `${checks.filter((c) => c.done).length}/${checks.length}`
      : !isDone && row.priority === 3
        ? 'High'
        : !isDone && row.priority === 2
          ? 'Medium'
          : '';
  const preview =
    row.status === 'note' && !checks.length && !row.people?.trim() && !/^https?:\/\/\S+$/.test(first) ? first : '';
  const origin =
    titles && (row.status === 'open' || row.status === 'suggested')
      ? taskOrigin(
          {
            meeting: row.meeting_id ? `${row.profile}:${row.meeting_id}` : null,
            source: row.source,
            people: row.people,
          },
          titles,
        )
      : '';
  return { extra, preview, origin };
}

// A done task the done check closed: "Closed by Codex · <reason>" and the evidence link, for its row in Done and its page.
// An open one whose done verdict the evidence rule turned down: "Maybe done · <reason>" and the link.
export function closedMeta(row: ItemRow): { text: string; url: string | null } | null {
  const c =
    row.status === 'done' || row.status === 'dismissed'
      ? closedByCodex(row.tags, row.text)
      : maybeDone(row.tags, row.text);
  return c ? { text: c.reason ? `${c.label} · ${c.reason}` : c.label, url: c.url } : null;
}

// The due text of an open task row: Nd late, the day and time, or only the time when the row sits under its day (inDay). None for notes, done rows, undated tasks and the 09:00 and 19:00 slots.
export function dueText(row: ItemRow, now: number, inDay?: boolean) {
  const at = atTime(row.at);
  if (at == null || row.status === 'note' || row.status === 'done') return null;
  const late = lateDays(at, now);
  const slot = new Date(at).getMinutes() === 0 && [MORNING, EVENING].includes(new Date(at).getHours());
  return late > 0 ? `${late}d late` : !inDay ? when(at, now) : slot ? null : clock(at);
}

// A Today task row's title and meta: Untitled for a blank title; an overdue row shows its due text ("3d late"), others the risk note or clock and origin (else the extra).
export function todayTaskText(
  r: ItemRow,
  late: boolean,
  risk: string | undefined,
  parts: { extra?: string; origin?: string },
  now: number,
) {
  const due = atTime(r.at);
  const meta = [due != null && hasTime(due) ? clock(due) : '', parts.origin || parts.extra].filter(Boolean).join(' · ');
  return {
    title: taskTitle(r),
    due: late ? dueText(r, now) : null,
    meta: late ? undefined : (risk ?? (meta || undefined)),
  };
}

// What a task row shows apart from its text: done or note, whether selection can pick it, days late, the due text and its class
// (late when past, today when due today; overdue marks a past time today for screen readers), the badge, the snooze target and
// which swipes it gets (pick: none, delete: only delete for notes and done rows, full: done, snooze and delete).
export function taskRowState(
  row: ItemRow,
  now: number,
  opts: { inDay?: boolean; today?: { late: boolean }; picking?: boolean } = {},
) {
  const at = atTime(row.at);
  const isDone = row.status === 'done' || row.status === 'dismissed';
  const isNote = row.status === 'note';
  const late = at != null ? lateDays(at, now) : 0;
  const due = dueText(row, now, opts.inDay);
  const past = at != null && at < now;
  const dueClass = past ? 'as-due late' : late === 0 ? 'as-due today' : 'as-due';
  const badge: 'late' | 'review' | null = opts.today?.late ? 'late' : row.status === 'suggested' ? 'review' : null;
  const swipe: 'pick' | 'delete' | 'full' = opts.picking ? 'pick' : isNote || isDone ? 'delete' : 'full';
  return {
    isDone,
    isNote,
    pickable: !isDone && !isNote,
    late,
    due,
    dueClass,
    overdue: past && late <= 0,
    badge,
    later: nextNine(new Date(Math.max(at ?? 0, now)), row.profile),
    swipe,
  };
}
