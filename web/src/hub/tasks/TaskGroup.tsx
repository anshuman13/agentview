import { Fragment, useState } from 'react';
import type { ItemRow } from '../data/sync';
import type { Drag } from '../gestures/drag';
import { Button, sectionCount, SectionHeader } from '../../ui';
import { SOURCE_MORE } from '../../../../shared/tasks/taskGroups';
import { TaskRow } from './Task';
import { shownTitle } from '../../../../shared/util';

export type Day = { key: string; label: string; day: number | null; rows: ItemRow[] };

type ListProps = {
  rows: ItemRow[];
  sectionKey?: string;
  droppable?: boolean;
  inDay?: boolean;
  mark?: string;
  drag: Drag<ItemRow> | null;
  picked: Set<string> | null;
  onOpen: (r: ItemRow) => void;
  start: (item: ItemRow, key: string, title: string) => (e: React.PointerEvent) => void;
};

export function TaskList({
  rows,
  sectionKey,
  droppable = true,
  inDay = false,
  mark,
  drag,
  picked,
  onOpen,
  start,
}: ListProps) {
  const over = sectionKey && droppable && drag?.over?.section === sectionKey ? drag.over.index : -1;
  const shown = rows.filter((r) => r.profile + r.id !== drag?.key);
  return (
    <div className="ui-group" data-drop={droppable ? sectionKey : undefined}>
      {rows.map((r) => {
        const k = r.profile + r.id;
        const line = over >= 0 && shown[over] && shown[over].profile + shown[over].id === k;
        return (
          <Fragment key={k}>
            {line && <div className="as-drop-line" />}
            <TaskRow
              row={r}
              inDay={inDay}
              mark={mark}
              picking={!!picked}
              selected={picked?.has(k)}
              onOpen={() => onOpen(r)}
              onGrab={sectionKey ? start(r, k, shownTitle(r)) : undefined}
              lifted={drag?.key === k}
            />
          </Fragment>
        );
      })}
      {over >= 0 && over >= shown.length && <div className="as-drop-line" />}
      {droppable && drag && !rows.length && <div className="as-drop-empty">Drop here</div>}
    </div>
  );
}

export function DayGroup({
  d,
  action,
  ...list
}: Omit<ListProps, 'rows' | 'sectionKey' | 'droppable' | 'inDay'> & { d: Day; action?: React.ReactNode }) {
  const [all, setAll] = useState(false);
  if (!d.rows.length && !list.drag) return null;
  const droppable = d.day != null || d.key === 'nodate';
  const cut = d.key.startsWith('src:') && !all && d.rows.length > SOURCE_MORE;
  const rows = cut ? d.rows.slice(0, SOURCE_MORE) : d.rows;
  return (
    <section
      id={`tasks-${d.key}`}
      data-day={d.key}
      className={list.drag?.over?.section === d.key && droppable ? 'as-target' : undefined}
    >
      <SectionHeader label={d.label} count={cut ? d.rows.length : sectionCount(d.rows.length)} meta={action} />
      <TaskList {...list} rows={rows} sectionKey={d.key} droppable={droppable} inDay={d.day != null} />
      {cut && (
        <Button variant="ghost" small onClick={() => setAll(true)}>
          {`${d.rows.length - SOURCE_MORE} more`}
        </Button>
      )}
    </section>
  );
}
