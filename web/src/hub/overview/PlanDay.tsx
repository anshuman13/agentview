import { useEffect, useState } from 'react';
import type { Meeting } from '../wiki/data/wiki';
import { atTime } from '../tasks/data/engine';
import { planToday, timedMeetings, type Span } from '../tasks/data/plan';
import type { ItemRow } from '../data/sync';
import { Button, ListRow, SectionHeader, toast } from '../../ui';
import { plural } from '../../ui/util';

import { useActions } from '../useActions';
import { clock, hasTime } from '../tasks/week/time';
import { taskTitle } from '../tasks/taskMeta';
import { shownTitle } from '../../../../shared/util';

type Slot = { task: ItemRow; span: Span };

const propose = (meetings: Meeting[], tasks: ItemRow[], now: number): Slot[] =>
  planToday(
    tasks.map((task) => ({ task, title: shownTitle(task), due: atTime(task.at), timed: hasTime(atTime(task.at)) })),
    timedMeetings(meetings).map((m) => [m.starts_at!, m.ends_at!] as Span),
    now,
  ).map((p) => ({ task: p.task.task, span: p.span }));

// Plan your day, from the Home More menu: slots for today's estimated tasks in the free work gaps; Accept sets each
// task's due time, with one undo.
export function PlanDay({
  meetings,
  tasks,
  now,
  onClose,
}: {
  meetings: Meeting[];
  tasks: ItemRow[];
  now: number;
  onClose: () => void;
}) {
  const act = useActions();
  const [plan, setPlan] = useState<Slot[]>(() => propose(meetings, tasks, now));
  useEffect(() => {
    if (!plan.length) {
      toast('No estimated task fits the free time today');
      onClose();
    }
  }, [plan, onClose]);
  const accept = (slots: Slot[]) => {
    for (const { task, span } of slots) act.edit(task, { at: span[0] });
    const left = plan.filter((x) => !slots.includes(x));
    setPlan(left);
    toast(`Planned ${plural(slots.length, 'task')}`, {
      undo: () => slots.forEach(({ task }) => act.edit(task, { at: task.at })),
    });
  };
  if (!plan.length) return null;
  return (
    <section>
      <SectionHeader
        label="Plan your day"
        meta={
          <Button small variant="ghost" onClick={onClose}>
            Close
          </Button>
        }
      />
      <div className="as-group">
        {[...plan]
          .sort((a, b) => a.span[0] - b.span[0])
          .map((x) => (
            <ListRow
              size="nav"
              key={x.task.profile + x.task.id}
              label={taskTitle(x.task)}
              description={`${clock(x.span[0])} - ${clock(x.span[1])}`}
              trailing={
                <Button variant="ghost" small onClick={() => accept([x])}>
                  Accept
                </Button>
              }
            />
          ))}
      </div>
      <Button variant="primary" small onClick={() => accept(plan)}>
        Accept all
      </Button>
    </section>
  );
}
