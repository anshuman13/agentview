import type { ItemRow } from '../../data/sync';
import type { Drag } from '../../gestures/drag';
import { Icon } from '../../../ui/Icon';
import type { Day } from '../TaskGroup';
import type { WeekCell } from '../../../../../shared/tasks/taskDays';
import { Pressable } from '../../../ui';

export const STRIP = 'strip:';

export function cellText(c: WeekCell, i: number) {
  return {
    weekday: i === 0 ? 'Today' : new Date(c.day).toLocaleDateString([], { weekday: 'short' }),
    date: new Date(c.day).getDate(),
  };
}

// The shown group a tap on the cell scrolls to: the day's own group, else the next one after it, ending at No date.
export function stripTarget(days: Day[], day: number) {
  return days.find((d) => d.rows.length > 0 && (d.day ?? Infinity) >= day)?.key;
}

type Props = {
  cells: WeekCell[];
  days: Day[];
  drag: Drag<ItemRow> | null;
  scroller: React.RefObject<HTMLElement | null>;
};

export function WeekStrip({ cells, days, drag, scroller }: Props) {
  const go = (day: number) => {
    const key = stripTarget(days, day);
    const box = scroller.current;
    const el = key && box?.querySelector<HTMLElement>(`#tasks-${key}`);
    if (el && box)
      box.scrollTo({
        top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top,
        behavior: 'smooth',
      });
  };
  return (
    <div className="tk-strip" role="group" aria-label="This week">
      {cells.map((c, i) => {
        const t = cellText(c, i);
        return (
          <Pressable
            key={c.day}
            className={`tk-strip-cell${drag?.over?.section === STRIP + c.day ? ' over' : ''}`}
            data-drop={STRIP + c.day}
            onClick={() => go(c.day)}
          >
            <span className="tk-strip-day">{t.weekday}</span>
            <span className="tk-strip-date">{t.date}</span>
            <span className="tk-strip-counts">
              {c.tasks > 0 && (
                <span aria-label={`${c.tasks} tasks`}>
                  <Icon name="check" small />
                  {c.tasks}
                </span>
              )}
              {c.tasks > 0 && c.meetings > 0 && ' · '}
              {c.meetings > 0 && (
                <span aria-label={`${c.meetings} meetings`}>
                  <Icon name="calendar" small />
                  {c.meetings}
                </span>
              )}
            </span>
          </Pressable>
        );
      })}
    </div>
  );
}
