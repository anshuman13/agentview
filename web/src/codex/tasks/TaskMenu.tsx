import { atTime } from '../data/tasks/engine';
import type { ItemRow, Profile } from '../data/sync';
import { MenuItem } from '../../ui';
import { FILTER_LABEL } from '../view';
import { useActions } from '../useActions';
import { taskMenu } from '../../../../shared/chat/actionMenu';

const DAY = 86400_000;

export const lateDays = (at: number, now: number) =>
  Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / DAY);

// A task's More menu items from the shared taskMenu keys. late: due before today. onPick runs before each item's action.
export function TaskMenuItems({
  row,
  late,
  onOpen,
  onPick,
}: {
  row: ItemRow;
  late: boolean;
  onOpen: () => void;
  onPick?: () => void;
}) {
  const act = useActions();
  const other: Profile = row.profile === 'work' ? 'personal' : 'work';
  const pick = (f: () => void) => () => {
    onPick?.();
    f();
  };
  const items: Record<string, React.ReactNode> = {
    open: (
      <MenuItem key="open" icon="arrow-right" onClick={pick(onOpen)}>
        Open
      </MenuItem>
    ),
    moveToday: (
      <MenuItem key="moveToday" icon="arrow-up" onClick={pick(() => act.moveToToday([row], Date.now()))}>
        Move to today
      </MenuItem>
    ),
    snooze: (
      <MenuItem key="snooze" icon="clock" onClick={pick(() => act.snoozeLater(row, Date.now()))}>
        Snooze
      </MenuItem>
    ),
    tomorrow: (
      <MenuItem key="tomorrow" icon="calendar" onClick={pick(() => act.tomorrow(row))}>
        Tomorrow
      </MenuItem>
    ),
    notDone: (
      <MenuItem key="notDone" icon="discard" onClick={pick(() => act.reopen(row))}>
        Not done
      </MenuItem>
    ),
    restore: (
      <MenuItem key="restore" icon="discard" onClick={pick(() => act.restore(row))}>
        Restore
      </MenuItem>
    ),
    move: (
      <MenuItem key="move" icon="arrow-swap" onClick={pick(() => void act.move(row, other))}>
        Move to {FILTER_LABEL[other]}
      </MenuItem>
    ),
    delete: (
      <MenuItem key="delete" icon="trash" danger onClick={pick(() => act.remove(row))}>
        Delete
      </MenuItem>
    ),
  };
  return <>{taskMenu(row.status ?? '', late).map((k) => items[k])}</>;
}

// A row's due day is before today.
export const isLateRow = (row: ItemRow, now: number) => {
  const at = atTime(row.at);
  return at != null && lateDays(at, now) > 0;
};
