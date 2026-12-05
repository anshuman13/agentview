import type { ReactNode } from 'react';
import type { AssistantStore } from './data/store';
import type { useSyncGate } from './data';
import type { ItemRow } from './data/sync';
import type { Drag } from './gestures/drag';
import type { useSplit } from './tasks/split';
import type { useActions } from './tasks/Task';
import type { Day } from './tasks/TaskGroup';
import { moveOverdue } from './tasks/rowMoves';
import { WeekBoard } from './tasks/WeekBoard';
import { UnassignedSection } from './tasks/UnassignedGroup';
import { allClearText } from './tasks/time';
import { Review } from './Overview';
import { Icon } from '../ui/Icon';
import { EmptyState } from '../ui/Panel';
import { Button } from '../ui/Button';
import { Section, sectionCount } from '../ui/Section';
import { Skeleton } from '../ui/Skeleton';
import { syncedAt } from '../../../shared/syncText';

export function SyncBanners({ gate, store, calError, retryCalendar, now }: { gate: ReturnType<typeof useSyncGate>; store: AssistantStore; calError: string; retryCalendar: () => Promise<unknown>; now: number }) {
  const synced = <span className="as-synced">{syncedAt(gate.last, now)}</span>;
  return (
    <>
      {gate.reconnecting && <div className="as-error muted"><Icon name="sync" small /> Reconnecting to the hub…{synced}</div>}
      {gate.error && !gate.reconnecting && <button className="as-error" onClick={() => store.syncNow()}><Icon name="warning" small /> Sync failed: {gate.error}. Your changes are kept on this device.{synced}</button>}
      {calError && <div className="as-error"><Icon name="warning" small /> Calendar not updated <span title={calError} aria-label={calError}><Icon name="info" small /></span> · <Button variant="plain" size="sm" onClick={() => void retryCalendar()}>Retry</Button></div>}
    </>
  );
}

type Toggle = { open: boolean; onToggle: () => void };

export function TaskSections({ s, days, startOfDay, now, board, loading, empty, fresh, older, picked, drag, act, rows, section, openRow, start, onRest, olderToggle, doneToggle }: {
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
      {board && <WeekBoard tasks={[...s.overdue, ...s.today, ...s.later]} meetings={s.meetings} now={now} drag={drag} onOpen={openRow} start={start} onRest={onRest} />}
      {!board && s.overdue.length > 0 && (
        <section>
          <Section label="Overdue" count={sectionCount(s.overdue.length)} action={!picked && <Button variant="quiet" size="sm" onClick={() => moveOverdue(act, s.overdue, startOfDay)}>Move all to today</Button>} />
          {rows(s.overdue, 'overdue', false)}
        </section>
      )}
      {!board && section(days[0])}
      <Review rows={fresh} />
      {older.length > 0 && (
        <section>
          <Section label="Older to review" count={sectionCount(older.length)} open={olderToggle.open} onToggle={olderToggle.onToggle} />
          {olderToggle.open && <Review rows={older} />}
        </section>
      )}
      {!board && days.slice(1).map(section)}
      {loading ? <Skeleton /> : empty && (
        <EmptyState size="md" icon="pass" title={allClearText(s.meetings, now)} />
      )}
      <UnassignedSection rows={s.unassigned} dropped={s.dropped} now={now} />
      {s.doneToday.length > 0 && (
        <section>
          <Section label="Done" count={s.doneToday.length} open={doneToggle.open} onToggle={doneToggle.onToggle} action={doneToggle.open && <Button variant="quiet" size="sm" onClick={() => act.bulk(s.doneToday, 'clear')}>Clear</Button>} />
          {doneToggle.open && rows(s.doneToday)}
        </section>
      )}
    </>
  );
}
