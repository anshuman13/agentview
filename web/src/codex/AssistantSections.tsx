import type { ReactNode } from 'react';
import type { AssistantStore } from './data/store';
import type { useSyncGate } from './data';
import type { ItemRow } from './data/sync';
import type { Drag } from './gestures/drag';
import type { useSplit } from './tasks/split';
import type { useActions } from './tasks/Task';
import type { Day } from './tasks/TaskGroup';
import { moveOverdue } from './tasks/rowMoves';
import { WeekBoard } from './tasks/week/WeekBoard';
import { UnassignedSection } from './tasks/UnassignedGroup';
import { allClearText } from './tasks/week/time';
import { Review } from './Overview';
import { Icon } from '../ui/Icon';
import { Button, EmptyState, Pressable, sectionCount, SectionHeader, Skeleton, Tooltip } from '../ui';
import { syncedAt } from '../../../shared/text/syncText';

export function SyncBanners({
  gate,
  store,
  calError,
  retryCalendar,
  now,
}: {
  gate: ReturnType<typeof useSyncGate>;
  store: AssistantStore;
  calError: string;
  retryCalendar: () => Promise<unknown>;
  now: number;
}) {
  const synced = <span className="as-synced">{syncedAt(gate.last, now)}</span>;
  return (
    <>
      {gate.reconnecting && (
        <div className="as-error muted">
          <Icon name="sync" small /> Reconnecting to the hub…{synced}
        </div>
      )}
      {gate.error && !gate.reconnecting && (
        <Pressable className="as-error" onClick={() => store.syncNow()}>
          <Icon name="warning" small /> Sync failed: {gate.error}. Your changes are kept on this device.{synced}
        </Pressable>
      )}
      {calError && (
        <div className="as-error">
          <Icon name="warning" small /> Calendar not updated{' '}
          <Tooltip text={calError}>
            <span aria-label={calError}>
              <Icon name="info" small />
            </span>
          </Tooltip>{' '}
          ·{' '}
          <Button variant="ghost" small onClick={() => void retryCalendar()}>
            Retry
          </Button>
        </div>
      )}
    </>
  );
}

type Toggle = { open: boolean; onToggle: () => void };

export function TaskSections({
  s,
  days,
  startOfDay,
  now,
  board,
  loading,
  empty,
  fresh,
  older,
  picked,
  drag,
  act,
  rows,
  section,
  openRow,
  start,
  onRest,
  olderToggle,
  doneToggle,
}: {
  s: ReturnType<typeof useSplit>;
  days: Day[];
  startOfDay: number;
  now: number;
  board: boolean;
  loading: boolean;
  empty: boolean;
  fresh: ItemRow[];
  older: ItemRow[];
  picked: Set<string> | null;
  drag: Drag<ItemRow> | null;
  act: ReturnType<typeof useActions>;
  rows: (rs: ItemRow[], key?: string, droppable?: boolean) => ReactNode;
  section: (d: Day) => ReactNode;
  openRow: (r: ItemRow) => void;
  start: React.ComponentProps<typeof WeekBoard>['start'];
  onRest: React.ComponentProps<typeof WeekBoard>['onRest'];
  olderToggle: Toggle;
  doneToggle: Toggle;
}) {
  return (
    <>
      {board && (
        <WeekBoard
          tasks={[...s.overdue, ...s.today, ...s.later]}
          meetings={s.meetings}
          now={now}
          drag={drag}
          onOpen={openRow}
          start={start}
          onRest={onRest}
        />
      )}
      {!board && s.overdue.length > 0 && (
        <section>
          <SectionHeader
            label="Overdue"
            count={sectionCount(s.overdue.length)}
            meta={
              !picked && (
                <Button variant="ghost" small onClick={() => moveOverdue(act, s.overdue, startOfDay)}>
                  Move all to today
                </Button>
              )
            }
          />
          {rows(s.overdue, 'overdue', false)}
        </section>
      )}
      {!board && section(days[0])}
      <Review rows={fresh} />
      {older.length > 0 && (
        <section>
          <SectionHeader
            label="Older to review"
            count={sectionCount(older.length)}
            open={olderToggle.open}
            onToggle={olderToggle.onToggle}
          />
          {olderToggle.open && <Review rows={older} />}
        </section>
      )}
      {!board && days.slice(1).map(section)}
      {loading ? <Skeleton /> : empty && <EmptyState look="line" title={allClearText(s.meetings, now)} />}
      <UnassignedSection rows={s.unassigned} dropped={s.dropped} now={now} />
      {s.doneToday.length > 0 && (
        <section>
          <SectionHeader
            label="Done"
            count={s.doneToday.length}
            open={doneToggle.open}
            onToggle={doneToggle.onToggle}
            meta={
              doneToggle.open && (
                <Button variant="ghost" small onClick={() => act.bulk(s.doneToday, 'clear')}>
                  Clear
                </Button>
              )
            }
          />
          {doneToggle.open && rows(s.doneToday)}
        </section>
      )}
    </>
  );
}
