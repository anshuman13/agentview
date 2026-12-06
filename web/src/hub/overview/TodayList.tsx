import type { TodayEntry } from '../../../../shared/workspace/overview';
import type { Meeting } from '../wiki/data/wiki';
import { joinMinutes, meetingBadge } from '../meetings/data/meetings';
import { atTime } from '../tasks/data/engine';
import { atRisk, minutesText, type Span } from '../tasks/data/plan';
import type { ItemRow } from '../data/sync';
import { Badge, Button, ListRow, Pressable, SectionHeader } from '../../ui';
import { safeHref, save } from '../../ui/util';
import { openMeeting, openTask, setView } from '../view';
import { useActions } from '../useActions';
import { clock, when } from '../tasks/week/time';
import { TaskRow } from '../tasks/Task';
import { blockId, isBlock, meetingTitle, shownTitle } from '../../../../shared/util';

export const doneCount = (done: number, open: number) => (done > 0 ? `${done} of ${done + open} done` : undefined);

// "N of M done" for today: tasks done today against those plus the open ones due today or overdue; undated ones do not count.
export function todayDone(doneToday: ItemRow[], dueToday: ItemRow[], overdue: ItemRow[]) {
  const open = new Set(
    [...dueToday, ...overdue].filter((r) => r.status === 'open' && r.at != null).map((r) => r.profile + r.id),
  ).size;
  return doneCount(doneToday.filter((r) => r.status === 'done').length, open);
}

// Scrolls a Tasks section into view once the page has rendered it.
function showSection(id: string, tries = 20) {
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ block: 'start' });
  else if (tries > 0) requestAnimationFrame(() => showSection(id, tries - 1));
}

export const DoneBadge = ({ text }: { text?: string }) => (text ? <span className="badge quiet">{text}</span> : null);

// "At risk · due ... · N short" for each dated task the free time before its due time cannot cover, keyed by profile + id.
// A task whose meeting block is still ahead is planned, so it is left out.
export function riskNotes(tasks: ItemRow[], meetings: Meeting[], now: number): Map<string, string> {
  const timed = meetings.filter(
    (m) =>
      m.starts_at != null && m.ends_at != null && m.ends_at > m.starts_at && m.ends_at - m.starts_at < 20 * 3600_000,
  );
  const blocked = new Set(timed.filter((m) => isBlock(m.id) && m.ends_at! > now).map((m) => `${m.profile}:${m.id}`));
  const dated = tasks.flatMap((r) => {
    const due = atTime(r.at);
    return due != null && !blocked.has(`${r.profile}:${blockId(r.id)}`) ? [{ title: shownTitle(r), due, r }] : [];
  });
  const risk = atRisk(
    dated,
    timed.map((m) => [m.starts_at!, m.ends_at!] as Span),
    now,
  );
  return new Map(
    risk.map(({ task, short }) => [
      task.r.profile + task.r.id,
      `At risk · due ${when(task.due, now)} · ${minutesText(short)} short`,
    ]),
  );
}

function MeetingRow({ m, now }: { m: Meeting; now: number }) {
  const live = meetingBadge(m, now);
  const link = m.calendar_url ? safeHref(m.calendar_url) : '';
  const soon = link ? joinMinutes(m, now) : null;
  return (
    <ListRow
      size="nav"
      role="button"
      tabIndex={0}
      label={meetingTitle(m)}
      description={soon ? `Starts in ${soon} min` : clock(m.starts_at!)}
      trailing={
        live ? (
          <Badge status="running" label="Live" />
        ) : soon ? (
          <Button
            variant="primary"
            small
            icon="device-camera-video"
            href={link}
            target="_blank"
            onClick={(e) => e.stopPropagation()}
          >
            Join
          </Button>
        ) : undefined
      }
      onClick={() => openMeeting(m)}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          openMeeting(m);
        }
      }}
    />
  );
}

// Home Today from todayRows: the morning brief row until opened, overdue first (three or more fold into one row opening
// Tasks, with Move N overdue to today in the header), then the rest of today in time order; 7 rows, then a dimmed line of
// links on the section edge: "N more in Tasks", "N without a date" and "N from recent meetings", all opening Tasks there.
export function TodayList({
  entries,
  meetings,
  overdue,
  tasks,
  risk,
  now,
  doneText,
  brief,
}: {
  entries: TodayEntry[];
  meetings: Meeting[];
  overdue: ItemRow[];
  tasks: ItemRow[];
  risk: Map<string, string>;
  now: number;
  doneText?: string;
  brief?: { meta: string; onOpen: () => void };
}) {
  const act = useActions();
  const key = (r: { profile: string; id: string }) => `${r.profile}:${r.id}`;
  const byKey = new Map<string, ItemRow>([...overdue, ...tasks].map((r) => [key(r), r]));
  const meetingByKey = new Map(meetings.map((m) => [key(m), m]));
  if (!entries.length) return null;
  const fold = entries.find((x) => x.kind === 'fold');
  const folded = fold?.kind === 'fold' ? fold.keys.map((k) => byKey.get(k)!) : undefined;
  const header = (doneText || folded) && (
    <>
      {folded && (
        <Button
          small
          variant="ghost"
          onClick={() => {
            act.moveToToday(folded, now);
          }}
        >
          Move {folded.length} overdue to today
        </Button>
      )}
      {doneText && <span className="badge quiet">{doneText}</span>}
    </>
  );
  const toTasks = (k: string) => {
    if (k === 'unassigned') save('codex.fold.tasks-unassigned', true);
    setView({ list: 'tasks', open: null });
    if (k === 'undated') showSection('tasks-nodate');
    if (k === 'unassigned') showSection('tasks-unassigned');
  };
  const countText = (x: { kind: 'more' | 'undated' | 'unassigned'; count: number }) =>
    x.kind === 'more'
      ? `${x.count} more in Tasks`
      : x.kind === 'undated'
        ? `${x.count} without a date`
        : `${x.count} from recent meetings`;
  const rowOf = (x: TodayEntry) => {
    if (x.kind === 'fold')
      return (
        <ListRow
          size="nav"
          key="overdue"
          role="button"
          tabIndex={0}
          className="ov-task"
          label={`${x.keys.length} overdue`}
          description="Open Tasks to go through them"
          trailing={<Badge status="late" label="Overdue" />}
          onClick={() => toTasks('overdue')}
        />
      );
    if (x.kind === 'brief')
      return (
        brief && (
          <ListRow
            size="nav"
            key="brief"
            role="button"
            tabIndex={0}
            icon="note"
            label="Morning brief"
            description={brief.meta || undefined}
            onClick={brief.onOpen}
          />
        )
      );
    if (x.kind === 'meeting') return <MeetingRow key={x.key} m={meetingByKey.get(x.key)!} now={now} />;
    if ('count' in x) return null;
    const r = byKey.get(x.key)!;
    return (
      <TaskRow
        key={x.key}
        row={r}
        onOpen={() => openTask(r)}
        today={{ late: x.kind === 'late', risk: risk.get(r.profile + r.id) }}
      />
    );
  };
  const shown = entries.map(rowOf).filter(Boolean);
  const counts = entries.flatMap((x) =>
    x.kind === 'more' || x.kind === 'undated' || x.kind === 'unassigned' ? [x] : [],
  );
  return (
    <section className="ov-today">
      <SectionHeader label="Today" meta={header || undefined} />
      {shown.length > 0 && <div className="as-group">{shown}</div>}
      {counts.length > 0 && (
        <p className="ov-hint">
          {counts.map((x, i) => (
            <span key={x.kind}>
              {i > 0 && ' · '}
              <Pressable link onClick={() => toTasks(x.kind)}>
                {countText(x)}
              </Pressable>
            </span>
          ))}
        </p>
      )}
    </section>
  );
}
