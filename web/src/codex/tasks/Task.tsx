import type { ItemRow } from '../data/sync';
import { Icon } from '../../ui/Icon';
import { Row } from '../../ui/Row';
import { Hl } from '../../ui/util';
import { searchMarks } from '../../../../shared/taskSearch';
import { useActions } from '../useActions';
import { when } from './time';
import { Swipe } from '../gestures/Swipe';
import { rowKey } from './taskKeys';
import { Check } from './TaskCheck';
import { closedMeta, taskMetaParts, taskRowState, todayTaskText, useMeetingTitles } from './taskMeta';
import { Badge } from '../../ui/Badge';
import { shownTitle } from '../../../../shared/util';
import { TaskMenuItems } from './TaskMenu';

export { UNROLL, useActions } from '../useActions';
export { searchMarks };
export { dueText, todayTaskText } from './taskMeta';

// A touch hold on a row starts selection (see the drag gesture), so the row's long press does not open its menu.
const noHold = () => undefined;

// today: the row sits in Overview Today, with todayTaskText's title and meta, an Overdue badge when late, and a hold that opens its menu.
// inDay: the row sits under its day header, so it shows only an exact clock time.
// picking: selection mode, where a tap on a selectable row calls onOpen to toggle it and selected shows it chosen.
// mark: a search query whose plain words are bold in the title, or in a snippet in the meta when the title has none.
export function TaskRow({ row, onOpen, onGrab, lifted, inDay, picking, selected, mark, today, stacked }: { row: ItemRow; onOpen: () => void; onGrab?: (e: React.PointerEvent) => void; lifted?: boolean; inDay?: boolean; picking?: boolean; selected?: boolean; mark?: string; today?: { late: boolean; risk?: string }; stacked?: boolean }) {
  const act = useActions();
  const now = Date.now();
  const { isDone, isNote, pickable, late, due, dueClass, overdue, badge: badgeKind, later, swipe } = taskRowState(row, now, { inDay, today, picking });
  const parts = taskMetaParts(row, useMeetingTitles());
  const { extra, preview, origin } = parts;
  const badge = badgeKind === 'late' ? <Badge status="late" label="Overdue" /> : badgeKind === 'review' ? <Badge status="waiting" label="To review" /> : null;
  const text = today && todayTaskText(row, today.late, today.risk, parts, now);
  const closed = closedMeta(row);
  const marks = mark ? searchMarks(row, mark, shownTitle(row)) : null;
  const tail = marks?.snip ? <Hl text={marks.snip.text} hits={marks.snip.hits} /> : null;
  const meta = text ? (text.due ? <span className="as-due late">{text.due}</span> : text.meta) : closed ? (
    <>
      {closed.text}
      {closed.url && <>{' · '}<a href={closed.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Evidence</a></>}
    </>
  ) : due || extra || origin || tail ? (
    <>
      {due && <span className={dueClass}>{due}{overdue && <span className="sr-only"> overdue</span>}</span>}
      {due && (extra || origin) && ' · '}
      {[extra, origin].filter(Boolean).join(' · ')}
      {tail && (due || extra || origin) && ' · '}
      {tail}
    </>
  ) : preview;
  const body = (
    <Row plain className={`tk-row ${row.profile}${isDone ? ' checked' : ''}${lifted ? ' lifted' : ''}${selected ? ' selected' : ''}`} data-row={row.profile + row.id} onPointerDown={picking ? undefined : onGrab} onLongPress={today ? undefined : noHold} onClick={picking && !pickable ? undefined : onOpen} role="button" aria-pressed={picking && pickable ? !!selected : undefined} tabIndex={0} onKeyDown={(e) => e.target === e.currentTarget && (picking ? (pickable && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen())) : rowKey(e, row, onOpen, act))}
      leading={picking && !isNote ? <span className={`as-check${isDone ? ' on' : selected ? ' picked' : ''}`}><Icon name={selected || isDone ? 'pass-filled' : 'circle-large-outline'} /></span> : <Check row={row} />}
      title={text ? text.title : marks ? <Hl text={shownTitle(row)} hits={marks.title} /> : shownTitle(row)}
      meta={meta}
      state={stacked ? undefined : badge}
      below={stacked ? badge : undefined}
      menu={!picking && <TaskMenuItems row={row} late={late > 0} onOpen={onOpen} />}
    />
  );
  if (swipe === 'pick') return <Swipe>{body}</Swipe>;
  if (swipe === 'delete') return <Swipe onDelete={() => act.remove(row)}>{body}</Swipe>;
  return <Swipe onRight={() => act.done(row)} onLeft={() => act.snooze(row, later)} leftLabel={when(later, now)} onDelete={() => act.remove(row)}>{body}</Swipe>;
}
