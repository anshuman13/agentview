import { useRef, useState } from 'react';
import { hasTime, todayRows, type TodayEntry, type UpNextPick } from '../../../../shared/overview';
import type { Meeting } from '../data/wiki/wiki';
import { joinMinutes, meetingBadge } from '../data/meetings/meetings';
import { atTime, nextNine } from '../data/tasks/engine';
import { atRisk, minutesText, type Span } from '../data/tasks/plan';
import type { ItemRow } from '../data/sync';
import { Badge } from '../../ui/Badge';
import { Button, IconButton } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { Menu, MenuItem } from '../../ui/Menu';
import { Row } from '../../ui/Row';
import { Section } from '../../ui/Section';
import { haptic } from '../../ui/haptic';
import { safeHref, save } from '../../ui/util';
import { openMeeting, openTask, setView } from '../view';
import { useActions } from '../useActions';
import { clock, when } from '../tasks/time';
import { taskMetaParts, useMeetingTitles } from '../tasks/taskMeta';
import { Check } from '../tasks/TaskCheck';
import { TaskMenuItems } from '../tasks/TaskMenu';
import { dueText } from '../tasks/Task';
import { rowKey } from '../tasks/taskKeys';
import { Swipe } from '../gestures/Swipe';
import { blockId, isBlock, UNTITLED } from '../../../../shared/util';

export const doneCount = (done: number, open: number) => (done > 0 ? `${done} of ${done + open} done` : undefined);

// "N of M done" for today: tasks done today against those plus the open ones due today or overdue; undated ones do not count.
export function todayDone(doneToday: ItemRow[], dueToday: ItemRow[], overdue: ItemRow[]) {
  const open = new Set([...dueToday, ...overdue].filter((r) => r.status === 'open' && r.at != null).map((r) => r.profile + r.id)).size;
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
  const timed = meetings.filter((m) => m.starts_at != null && m.ends_at != null && m.ends_at > m.starts_at && m.ends_at - m.starts_at < 20 * 3600_000);
  const blocked = new Set(timed.filter((m) => isBlock(m.id) && m.ends_at! > now).map((m) => `${m.profile}:${m.id}`));
  const dated = tasks.flatMap((r) => {
    const due = atTime(r.at);
    return due != null && !blocked.has(`${r.profile}:${blockId(r.id)}`) ? [{ title: r.title, due, r }] : [];
  });
  const risk = atRisk(dated, timed.map((m) => [m.starts_at!, m.ends_at!] as Span), now);
  return new Map(risk.map(({ task, short }) => [task.r.profile + task.r.id, `At risk · due ${when(task.due, now)} · ${minutesText(short)} short`]));
}

// A Today task row's title and meta: Untitled for a blank title; an overdue row shows its due text ("3d late"), others the risk note or clock and origin.
export function todayTaskText(r: ItemRow, late: boolean, risk: string | undefined, parts: { extra?: string; origin?: string }, now: number) {
  const due = atTime(r.at);
  const meta = [due != null && hasTime(due) ? clock(due) : '', parts.extra, parts.origin].filter(Boolean).join(' · ');
  return { title: r.title || UNTITLED, due: late ? dueText(r, now) : null, meta: late ? undefined : risk ?? (meta || undefined) };
}

function TaskRow({ r, late, risk, now }: { r: ItemRow; late: boolean; risk?: string; now: number }) {
  const act = useActions();
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const text = todayTaskText(r, late, risk, taskMetaParts(r, useMeetingTitles()), now);
  const later = nextNine(new Date(Math.max(atTime(r.at) ?? 0, now)), r.profile);
  const open = () => openTask(r);
  return (
    <Swipe onRight={() => act.done(r)} onLeft={() => act.snooze(r, later)} leftLabel={when(later, now)} onDelete={() => act.remove(r)}>
      <Row plain className="ov-task" title={<button type="button" className="ov-hit" data-row={r.profile + r.id} onClick={open} onKeyDown={(e) => rowKey(e, r, open, act)}>{text.title}</button>}
        meta={text.due ? <span className="as-due late">{text.due}</span> : text.meta}
        onLongPress={() => setMenu(true)}
        leading={<Check row={r} />}
        trailing={(
          <>
            {late && <Badge status="late" reason="Overdue" />}
            <span className="ov-more">
              <IconButton ref={more} size="sm" icon="kebab-horizontal" label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)} />
              {menu && (
                <Menu trigger={more} onClose={() => setMenu(false)}>
                  <TaskMenuItems row={r} late={late} onOpen={open} onPick={() => { setMenu(false); haptic('tap'); }} />
                </Menu>
              )}
            </span>
          </>
        )} />
    </Swipe>
  );
}

function MeetingRow({ m, now }: { m: Meeting; now: number }) {
  const live = meetingBadge(m, now);
  const link = m.calendar_url ? safeHref(m.calendar_url) : '';
  const soon = link ? joinMinutes(m, now) : null;
  return (
    <Row plain role="button" tabIndex={0} title={m.title} meta={soon ? `Starts in ${soon} min` : clock(m.starts_at!)}
      trailing={live ? <Badge status="running" label="Live" /> : soon ? <Button variant="filled" size="sm" icon="device-camera-video" href={link} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Join</Button> : undefined}
      onClick={() => openMeeting(m)}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openMeeting(m); } }} />
  );
}

// Overview Today from todayRows: overdue first (three or more fold into one row opening Tasks, with Move N overdue to today in
// the header), then the rest of today in time order; 5 rows, then "N more in Tasks", "N without a date" and "N from recent
// meetings", all opening Tasks; the last opens the Unassigned section.
export function TodayList({ meetings, overdue, tasks, pick, risk, now, doneText, unassigned = 0 }: { meetings: Meeting[]; overdue: ItemRow[]; tasks: ItemRow[]; pick: UpNextPick; risk: Map<string, string>; now: number; doneText?: string; unassigned?: number }) {
  const act = useActions();
  const key = (r: { profile: string; id: string }) => `${r.profile}:${r.id}`;
  const byKey = new Map<string, ItemRow>([...overdue, ...tasks].map((r) => [key(r), r]));
  const meetingByKey = new Map(meetings.map((m) => [key(m), m]));
  const plain = (r: ItemRow) => ({ key: key(r), at: atTime(r.at), status: r.status });
  const entries = todayRows(overdue.map(plain), meetings.map((m) => ({ key: key(m), at: m.starts_at ?? null, ends_at: m.ends_at })), tasks.map(plain), pick, now, unassigned);
  if (!entries.length) return null;
  const fold = entries.find((x) => x.kind === 'fold');
  const folded = fold?.kind === 'fold' ? fold.keys.map((k) => byKey.get(k)!) : undefined;
  const header = (doneText || folded) && (
    <>
      {folded && <Button variant="quiet" size="sm" onClick={() => { haptic('success'); act.moveToToday(folded, now); }}>Move {folded.length} overdue to today</Button>}
      {doneText && <span className="badge quiet">{doneText}</span>}
    </>
  );
  const link = (k: string, title: string, meta?: string, trailing?: React.ReactNode) => {
    const toTasks = () => {
      if (k === 'unassigned') save('codex.fold.tasks-unassigned', true);
      setView({ list: 'tasks', open: null });
      if (k === 'undated') showSection('tasks-nodate');
      if (k === 'unassigned') showSection('tasks-unassigned');
    };
    return (
      <Row key={k} plain role="button" tabIndex={0} className="ov-task" title={title} meta={meta} trailing={trailing ?? <Icon name="chevron-right" small />} onClick={toTasks}
        onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toTasks(); } }} />
    );
  };
  const rowOf = (x: TodayEntry) => {
    if (x.kind === 'fold') return link('overdue', `${x.keys.length} overdue`, 'Open Tasks to go through them', <Badge status="late" reason="Overdue" />);
    if (x.kind === 'unassigned') return link(x.kind, `${x.count} from recent meetings`, 'Take or drop in Tasks');
    if ('count' in x) return link(x.kind, x.kind === 'more' ? `${x.count} more in Tasks` : `${x.count} without a date`);
    if (x.kind === 'meeting') return <MeetingRow key={x.key} m={meetingByKey.get(x.key)!} now={now} />;
    const r = byKey.get(x.key)!;
    return <TaskRow key={x.key} r={r} late={x.kind === 'late'} risk={risk.get(r.profile + r.id)} now={now} />;
  };
  return (
    <section className="ov-today">
      <Section label="Today" action={header || undefined} />
      <div className="as-group">{entries.map(rowOf)}</div>
    </section>
  );
}
