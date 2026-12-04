import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { UpNextRow } from '../../../../shared/overview';
import type { Meeting } from '../data/wiki/wiki';
import { countdown, isSolo, meetingBadge, meetingMeta } from '../data/meetings/meetings';
import { atTime } from '../data/tasks/engine';
import type { ItemRow } from '../data/sync';
import { Badge } from '../../ui/Badge';
import { Button, IconButton } from '../../ui/Button';
import { Menu, MenuItem } from '../../ui/Menu';
import { Row } from '../../ui/Row';
import { Section, sectionCount } from '../../ui/Section';
import { AskRow } from '../../ui/AskRow';
import { haptic } from '../../ui/haptic';
import { safeHref } from '../../ui/util';
import { openMeeting, openMeetingNotes, openTask, showSnack } from '../view';
import { UNROLL, useActions } from '../useActions';
import { clock } from '../tasks/time';
import { moveTo } from '../tasks/days';
import { UNTITLED } from '../../../../shared/util';
import { Check } from '../tasks/TaskCheck';
import { taskMetaParts, taskTitle, useMeetingTitles } from '../tasks/taskMeta';

const stop = (e: MouseEvent) => e.stopPropagation();

// Do today gives an undated task today's 09:00 slot (date only), as dropping it on Today does.
export function doToday(act: Pick<ReturnType<typeof useActions>, 'edit'>, task: ItemRow, now: number) {
  act.edit(task, { at: moveTo(task, new Date(now).setHours(0, 0, 0, 0)), ...UNROLL });
  showSnack('Moved to Today', () => act.edit(task, { at: task.at, rolls: task.rolls, rolled_from: task.rolled_from }));
}

// What to do now, from upNextRows: the Needs you rows with their inline action and "N more" opening the sheet, then the
// next meeting today with More (Prep, Open calendar, Notes) and the next timed task with Done, or an undated one with Do
// today, in lead order. The header count is the Needs you total.
export function UpNext({ rows, count, need, onMore, meeting, task, undated, hint, now, onPrep }: { rows: UpNextRow[]; count: number; need: (key: string) => ReactNode; onMore: () => void; meeting?: Meeting; task?: ItemRow; undated?: boolean; hint?: string; now: number; onPrep: () => void }) {
  const act = useActions();
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const calendar = meeting?.id.startsWith('cal:') ? safeHref(meeting.calendar_url) : undefined;
  const due = task && atTime(task.at);
  const titles = useMeetingTitles();
  const origin = task ? taskMetaParts(task, titles).origin : '';
  const meetingRow = meeting && (
    <Row plain key="meeting" role="button" tabIndex={0} title={meeting.title?.trim() || UNTITLED} meta={[countdown(meeting, now), meetingMeta(meeting, now)].filter(Boolean).join(' · ')}
      onClick={() => openMeeting(meeting)}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openMeeting(meeting); } }}
      trailing={(
        <span className="ov-actions" onClick={stop}>
          {meetingBadge(meeting, now) && <Badge status="running" label="Live" />}
          <span className="ov-more">
            <IconButton ref={more} size="sm" icon="kebab-horizontal" label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)} />
            {menu && (
              <Menu trigger={more} onClose={() => setMenu(false)}>
                {!isSolo(meeting) && <MenuItem icon="sparkle" onClick={() => { setMenu(false); onPrep(); }}>Prep</MenuItem>}
                {calendar && <MenuItem icon="calendar" href={calendar} onClick={() => setMenu(false)}>Open calendar</MenuItem>}
                <MenuItem icon="edit" onClick={() => { setMenu(false); openMeetingNotes(meeting); }}>Notes</MenuItem>
              </Menu>
            )}
          </span>
        </span>
      )} />
  );
  const taskRow = task && (undated ? (
    <Row plain key="task" className="ov-task" leading={<Check row={task} />} title={<button type="button" className="ov-hit" onClick={() => openTask(task)}>{taskTitle(task)}</button>}
      meta={['No date', origin].filter(Boolean).join(' · ')}
      trailing={<Button size="sm" variant="tinted" onClick={() => doToday(act, task, now)}>Do today</Button>} />
  ) : (
    <Row plain key="task" className="ov-task" title={<button type="button" className="ov-hit" onClick={() => openTask(task)}>{taskTitle(task)}</button>}
      meta={due != null ? clock(due) : undefined}
      trailing={<Button size="sm" variant="tinted" onClick={() => { haptic('success'); act.done(task); }}>Done</Button>} />
  ));
  return (
    <section>
      <Section label="Up next" count={sectionCount(count)} />
      <div className="as-group">
        {rows.map((r) => r.kind === 'need' ? need(r.key)
          : r.kind === 'more' ? <AskRow key="more" data-more="" title={`${r.count} more`} onClick={onMore} />
          : r.kind === 'meeting' ? meetingRow : taskRow)}
      </div>
      {hint && <p className="ov-hint">{hint}</p>}
    </section>
  );
}
