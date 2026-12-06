import { useState, type MouseEvent, type ReactNode } from 'react';
import type { UpNextRow } from '../../../../shared/workspace/overview';
import type { Meeting } from '../wiki/data/wiki';
import { countdown, isSolo, meetingBadge, meetingMeta } from '../meetings/data/meetings';
import { atTime } from '../tasks/data/engine';
import type { ItemRow } from '../data/sync';
import {
  Badge,
  Button,
  ListRow,
  MenuItem,
  MoreMenu,
  Pressable,
  sectionCount,
  SectionHeader,
  toast,
  Tooltip,
} from '../../ui';
import { AskRow } from '../AskRow';
import { safeHref } from '../../ui/util';
import { openMeeting, openMeetingNotes, openTask } from '../view';
import { UNROLL, useActions } from '../useActions';
import { clock } from '../tasks/week/time';
import { moveTo } from '../tasks/week/days';
import { meetingTitle } from '../../../../shared/util';
import { Check } from '../tasks/TaskCheck';
import { taskMetaParts, taskTitle, useMeetingTitles } from '../tasks/taskMeta';

const stop = (e: MouseEvent) => e.stopPropagation();

// Do today gives an undated task today's 09:00 slot (date only), as dropping it on Today does.
export function doToday(act: Pick<ReturnType<typeof useActions>, 'edit'>, task: ItemRow, now: number) {
  act.edit(task, { at: moveTo(task, new Date(now).setHours(0, 0, 0, 0)), ...UNROLL });
  toast('Moved to Today', {
    undo: () => act.edit(task, { at: task.at, rolls: task.rolls, rolled_from: task.rolled_from }),
  });
}

// What to do now, from upNextRows: the Needs you rows with their inline action and "N more" opening the sheet, then the
// next meeting today with More (Prep, Open calendar, Notes) and the next timed task with Done, or an undated one with Do
// today, in lead order. The header count is the Needs you total.
export function UpNext({
  rows,
  count,
  need,
  onMore,
  meeting,
  task,
  undated,
  hint,
  now,
  onPrep,
}: {
  rows: UpNextRow[];
  count: number;
  need: (key: string) => ReactNode;
  onMore: () => void;
  meeting?: Meeting;
  task?: ItemRow;
  undated?: boolean;
  hint?: string;
  now: number;
  onPrep: () => void;
}) {
  const act = useActions();
  const [menu, setMenu] = useState(false);
  const calendar = meeting?.id.startsWith('cal:') ? safeHref(meeting.calendar_url) : undefined;
  const due = task && atTime(task.at);
  const titles = useMeetingTitles();
  const origin = task ? taskMetaParts(task, titles).origin : '';
  const meetingRow = meeting && (
    <ListRow
      size="nav"
      key="meeting"
      role="button"
      tabIndex={0}
      label={meetingTitle(meeting)}
      description={[countdown(meeting, now), meetingMeta(meeting, now)].filter(Boolean).join(' · ')}
      onClick={() => openMeeting(meeting)}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          openMeeting(meeting);
        }
      }}
      trailing={
        <span className="ov-actions" onClick={stop}>
          {meetingBadge(meeting, now) && <Badge status="running" label="Live" />}
          <MoreMenu className="ov-more" open={menu} setOpen={setMenu}>
            {!isSolo(meeting) && (
              <MenuItem
                icon="sparkle"
                onClick={() => {
                  setMenu(false);
                  onPrep();
                }}
              >
                Prep
              </MenuItem>
            )}
            {calendar && (
              <MenuItem icon="calendar" href={calendar} onClick={() => setMenu(false)}>
                Open calendar
              </MenuItem>
            )}
            <MenuItem
              icon="edit"
              onClick={() => {
                setMenu(false);
                openMeetingNotes(meeting);
              }}
            >
              Notes
            </MenuItem>
          </MoreMenu>
        </span>
      }
    />
  );
  // The title is a button inside the row label, so it carries its own ellipsis and shows its full text when cut.
  const title = task && (
    <Tooltip text={taskTitle(task)} whenTruncated describe={false}>
      <Pressable type="button" className="ov-hit" onClick={() => openTask(task)}>
        {taskTitle(task)}
      </Pressable>
    </Tooltip>
  );
  const taskRow =
    task &&
    (undated ? (
      <ListRow
        size="nav"
        key="task"
        className="ov-task"
        icon={<Check row={task} />}
        label={title}
        description={['No date', origin].filter(Boolean).join(' · ')}
        actions={
          <Button variant="ghost" small onClick={() => doToday(act, task, now)}>
            Do today
          </Button>
        }
      />
    ) : (
      <ListRow
        size="nav"
        key="task"
        className="ov-task"
        icon={<Check row={task} />}
        label={title}
        description={due != null ? clock(due) : undefined}
        actions={
          <Button
            variant="ghost"
            small
            onClick={() => {
              act.done(task);
            }}
          >
            Done
          </Button>
        }
      />
    ));
  return (
    <section>
      <SectionHeader label="Up next" count={sectionCount(count)} />
      <div className="as-group">
        {rows.map((r) =>
          r.kind === 'need' ? (
            need(r.key)
          ) : r.kind === 'more' ? (
            <AskRow key="more" data-more="" title={`${r.count} more`} onClick={onMore} />
          ) : r.kind === 'meeting' ? (
            meetingRow
          ) : (
            taskRow
          ),
        )}
      </div>
      {hint && <p className="ov-hint">{hint}</p>}
    </section>
  );
}
