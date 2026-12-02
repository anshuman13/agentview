import { useRef, useState } from 'react';
import type { Meeting } from '../data/wiki/wiki';
import { joinMinutes, meetingBadge } from '../data/meetings/meetings';
import { atTime } from '../data/tasks/engine';
import { atRisk, minutesText, type Span } from '../data/tasks/plan';
import { collapse } from '../data/tasks/needsYou';
import type { ItemRow } from '../data/sync';
import { Badge } from '../../ui/Badge';
import { Button, IconButton, ShowAll } from '../../ui/Button';
import { Menu, MenuItem } from '../../ui/Menu';
import { Row } from '../../ui/Row';
import { Section } from '../../ui/Section';
import { haptic } from '../../ui/haptic';
import { safeHref } from '../../ui/util';
import { openMeeting, openTask, setView } from '../view';
import { useActions } from '../useActions';
import { clock, when } from '../tasks/time';
import { Check } from '../tasks/TaskCheck';
import { todayTaskMenu } from '../../../../shared/actionMenu';
import { blockId, isBlock } from '../../../../shared/util';

const SHOWN = 5;

export const doneCount = (done: number, open: number) => (done > 0 ? `${done} of ${done + open} done` : undefined);

// Three or more overdue tasks fold into one row.
export const OVERDUE_FOLD = 3;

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

function TaskRow({ r, late, risk, now }: { r: ItemRow; late: boolean; risk?: string; now: number }) {
  const act = useActions();
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const due = atTime(r.at);
  return (
    <Row plain className="ov-task" title={<button type="button" className="ov-hit" onClick={() => openTask(r)}>{r.title}</button>}
      meta={late ? undefined : risk ?? (due != null ? clock(due) : undefined)}
      onLongPress={() => setMenu(true)}
      leading={<Check row={r} />}
      trailing={(
        <>
          {late && <Badge status="late" reason="Overdue" />}
          <span className="ov-more">
            <IconButton ref={more} size="sm" icon="kebab-horizontal" label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)} />
            {menu && (
              <Menu trigger={more} onClose={() => setMenu(false)}>
                {todayTaskMenu(late).includes('moveToday') && <MenuItem icon="calendar" onClick={() => { setMenu(false); haptic('tap'); act.moveToToday([r], now); }}>Move to today</MenuItem>}
                <MenuItem icon="clock" onClick={() => { setMenu(false); haptic('tap'); act.snoozeLater(r, now); }}>Snooze to tomorrow</MenuItem>
                <MenuItem icon="arrow-right" onClick={() => { setMenu(false); openTask(r); }}>Open</MenuItem>
              </Menu>
            )}
          </span>
        </>
      )} />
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

// Overdue tasks first (three or more fold into one row opening Tasks, with Move N overdue to today in the header), then the
// rest of today's meetings and tasks in time order; 5 rows, then Show all. At-risk tasks lead their meta with At risk.
export function TodayList({ meetings, overdue, tasks, risk, now, done, open }: { meetings: Meeting[]; overdue: ItemRow[]; tasks: ItemRow[]; risk: Map<string, string>; now: number; done: number; open: number }) {
  const act = useActions();
  const [all, setAll] = useState(false);
  type Entry = { key: string; at: number; late?: true; r?: ItemRow; m?: Meeting; fold?: ItemRow[] };
  const late = collapse<Entry>(overdue.map((r) => ({ key: r.profile + r.id, at: atTime(r.at) ?? 0, late: true, r })), () => true, OVERDUE_FOLD,
    (xs) => ({ key: 'overdue', at: 0, fold: xs.map((x) => x.r!) }));
  const rows: Entry[] = [
    ...late,
    ...[
      ...meetings.map((m) => ({ key: `${m.profile}:${m.id}`, at: m.starts_at!, m })),
      ...tasks.map((r) => ({ key: r.profile + r.id, at: atTime(r.at) ?? 0, r })),
    ].sort((a, b) => a.at - b.at),
  ];
  if (!rows.length) return null;
  const shown = all ? rows : rows.slice(0, SHOWN);
  const doneText = doneCount(done, open);
  const folded = late[0]?.fold;
  const header = (doneText || folded) && (
    <>
      {folded && <Button variant="quiet" size="sm" onClick={() => { haptic('success'); act.moveToToday(folded, now); }}>Move {folded.length} overdue to today</Button>}
      {doneText && <span className="badge quiet">{doneText}</span>}
    </>
  );
  const rowOf = (x: Entry) => {
    if (x.fold) return <Row key={x.key} plain role="button" tabIndex={0} className="ov-task" title={`${x.fold.length} overdue`} meta="Open Tasks to go through them"
      trailing={<Badge status="late" reason="Overdue" />} onClick={() => setView({ list: 'tasks', open: null })}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setView({ list: 'tasks', open: null }); } }} />;
    if (x.m) return <MeetingRow key={x.key} m={x.m} now={now} />;
    return <TaskRow key={x.key} r={x.r!} late={!!x.late} risk={risk.get(x.key)} now={now} />;
  };
  return (
    <section className="ov-today">
      <Section label="Today" action={header || undefined} />
      <div className="as-group">{shown.map(rowOf)}</div>
      {rows.length > shown.length && <ShowAll count={rows.length} className="ov-more" onClick={() => setAll(true)} />}
    </section>
  );
}
