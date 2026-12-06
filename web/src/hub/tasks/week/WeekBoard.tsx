import type { ItemRow } from '../../data/sync';
import type { Drag } from '../../gestures/drag';
import { atTime } from '../../data/tasks/engine';
import { rowKey } from '../../data/sync';
import { openMeeting } from '../../view';
import { weekBoard } from '../../../../../shared/tasks/taskDays';
import { cellText, STRIP } from './WeekStrip';
import { TaskRow } from '../Task';
import { clock } from './time';
import { Icon } from '../../../ui/Icon';
import { meetingTitle, shownTitle } from '../../../../../shared/util';
import { Pressable } from '../../../ui';

type Meeting = { id: string; profile: string; title?: string | null; starts_at?: number | null };

type Props = {
  tasks: ItemRow[];
  meetings: Meeting[];
  now: number;
  drag: Drag<ItemRow> | null;
  onOpen: (r: ItemRow) => void;
  start: (item: ItemRow, key: string, title: string) => (e: React.PointerEvent) => void;
  onRest: (key: 'later' | 'nodate') => void;
};

// Today and the next 6 days side by side: each column shows the day's meetings, then its open tasks (overdue first in Today).
export function WeekBoard({ tasks, meetings, now, drag, onOpen, start, onRest }: Props) {
  const byKey = new Map<string, ItemRow | Meeting>([...tasks, ...meetings].map((r) => [rowKey(r as ItemRow), r]));
  const board = weekBoard(
    tasks.map((r) => ({ key: rowKey(r), at: atTime(r.at), status: r.status, rank: r.rank })),
    meetings.map((m) => ({ key: rowKey(m as ItemRow), at: m.starts_at ?? null })),
    now,
  );
  const startOfDay = new Date(now).setHours(0, 0, 0, 0);
  const { later, nodate } = board.rest;
  return (
    <div>
      <div className="tk-board" role="group" aria-label="Next 7 days">
        {board.columns.map((c, i) => {
          const t = cellText({ day: c.day, tasks: c.tasks.length, meetings: c.meetings.length }, i);
          const over = drag?.over?.section === STRIP + c.day;
          return (
            <section
              key={c.day}
              className={`tk-col${over ? ' over' : ''}`}
              data-drop={STRIP + c.day}
              aria-label={`${t.weekday} ${t.date}`}
            >
              <header className="tk-col-head">
                <span className="tk-strip-day">{t.weekday}</span>
                <span className="tk-strip-date">{t.date}</span>
                <span className="tk-strip-counts">
                  {c.tasks.length > 0 && (
                    <span aria-label={`${c.tasks.length} tasks`}>
                      <Icon name="check" small />
                      {c.tasks.length}
                    </span>
                  )}
                  {c.tasks.length > 0 && c.meetings.length > 0 && ' · '}
                  {c.meetings.length > 0 && (
                    <span aria-label={`${c.meetings.length} meetings`}>
                      <Icon name="calendar" small />
                      {c.meetings.length}
                    </span>
                  )}
                </span>
              </header>
              {c.meetings.map((k) => {
                const m = byKey.get(k) as Meeting;
                return (
                  <Pressable key={k} className="tk-col-meeting" onClick={() => openMeeting(m)}>
                    <span className="tk-col-clock">{clock(m.starts_at!)}</span> {meetingTitle(m)}
                  </Pressable>
                );
              })}
              {c.tasks.map((k) => {
                const r = byKey.get(k) as ItemRow;
                const late = (atTime(r.at) ?? startOfDay) < startOfDay;
                return (
                  <TaskRow
                    key={k}
                    row={r}
                    onOpen={() => onOpen(r)}
                    onGrab={start(r, r.profile + r.id, shownTitle(r))}
                    lifted={drag?.key === r.profile + r.id}
                    inDay={!late}
                    today={late ? { late } : undefined}
                  />
                );
              })}
              {!c.tasks.length && !c.meetings.length && <p className="tk-col-empty">Nothing planned</p>}
            </section>
          );
        })}
      </div>
      {(later > 0 || nodate > 0) && (
        <p className="tk-board-rest">
          {later > 0 && <Pressable onClick={() => onRest('later')}>{later} later</Pressable>}
          {later > 0 && nodate > 0 && ' · '}
          {nodate > 0 && <Pressable onClick={() => onRest('nodate')}>{nodate} without a date</Pressable>}
        </p>
      )}
    </div>
  );
}
