import { atTime, nextNine } from '../data/tasks/engine';
import type { ItemRow } from '../data/sync';
import { Icon } from '../../ui/Icon';
import { Row } from '../../ui/Row';
import { Hl } from '../../ui/util';
import { matchHits, parseQuery } from '../../../../shared/taskSearch';
import { snippet } from '../../../../shared/snippet';
import { useActions } from '../useActions';
import { clock, EVENING, MORNING, when } from './time';
import { Swipe } from '../gestures/Swipe';
import { rowKey } from './taskKeys';
import { Check } from './TaskCheck';
import { closedMeta, taskMetaParts, useMeetingTitles } from './taskMeta';
import { Badge } from '../../ui/Badge';
import { UNTITLED } from '../../../../shared/util';
import { lateDays, TaskMenuItems } from './TaskMenu';

export { UNROLL, useActions } from '../useActions';

// A touch hold on a row starts selection (see the drag gesture), so the row's long press does not open its menu.
const noHold = () => undefined;

// The due text of an open task row: Nd late, the day and time, or only the time when the row sits under its day (inDay). None for notes, done rows, undated tasks and the 09:00 and 19:00 slots.
export function dueText(row: ItemRow, now: number, inDay?: boolean) {
  const at = atTime(row.at);
  if (at == null || row.status === 'note' || row.status === 'done') return null;
  const late = lateDays(at, now);
  const slot = new Date(at).getMinutes() === 0 && [MORNING, EVENING].includes(new Date(at).getHours());
  return late > 0 ? `${late}d late` : !inDay ? when(at, now) : slot ? null : clock(at);
}

// A search query's plain words marked in the title; when the title has none, the marked snippet of the notes, people or source that matched. #tag, @person and chip tokens are never marked.
export function searchMarks(row: ItemRow, query: string) {
  const words = parseQuery(query).words;
  const plain = words.join(' ');
  const title = matchHits(row.title || UNTITLED, plain);
  const text = title.length || !words.length ? '' : snippet(words, row.text, row.people, row.source);
  return { title, snip: text ? { text, hits: matchHits(text, plain) } : null };
}

// inDay: the row sits under its day header, so it shows only an exact clock time.
// picking: selection mode, where a tap on a selectable row calls onOpen to toggle it and selected shows it chosen.
// mark: a search query whose plain words are bold in the title, or in a snippet in the meta when the title has none.
export function TaskRow({ row, onOpen, onGrab, lifted, inDay, picking, selected, mark }: { row: ItemRow; onOpen: () => void; onGrab?: (e: React.PointerEvent) => void; lifted?: boolean; inDay?: boolean; picking?: boolean; selected?: boolean; mark?: string }) {
  const act = useActions();
  const at = atTime(row.at);
  const now = Date.now();
  const isDone = row.status === 'done' || row.status === 'dismissed';
  const isNote = row.status === 'note';
  const pickable = !isDone && !isNote;
  const late = at != null ? lateDays(at, now) : 0;
  const due = dueText(row, now, inDay);
  const { extra, preview, origin } = taskMetaParts(row, useMeetingTitles());
  const later = nextNine(new Date(Math.max(at ?? 0, now)), row.profile);
  const closed = closedMeta(row);
  const marks = mark ? searchMarks(row, mark) : null;
  const tail = marks?.snip ? <Hl text={marks.snip.text} hits={marks.snip.hits} /> : null;
  const meta = closed ? (
    <>
      {closed.text}
      {closed.url && <>{' · '}<a href={closed.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Evidence</a></>}
    </>
  ) : due || extra || origin || tail ? (
    <>
      {due && <span className={at! < now ? 'as-due late' : late === 0 ? 'as-due today' : 'as-due'}>{due}{at! < now && late <= 0 && <span className="sr-only"> overdue</span>}</span>}
      {due && (extra || origin) && ' · '}
      {[extra, origin].filter(Boolean).join(' · ')}
      {tail && (due || extra || origin) && ' · '}
      {tail}
    </>
  ) : preview;
  const body = (
    <Row plain className={`tk-row ${row.profile}${isDone ? ' checked' : ''}${lifted ? ' lifted' : ''}${selected ? ' selected' : ''}`} data-row={row.profile + row.id} onPointerDown={picking ? undefined : onGrab} onLongPress={noHold} onClick={picking && !pickable ? undefined : onOpen} role="button" aria-pressed={picking && pickable ? !!selected : undefined} tabIndex={0} onKeyDown={(e) => e.target === e.currentTarget && (picking ? (pickable && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen())) : rowKey(e, row, onOpen, act))}
      leading={picking && !isNote ? <span className={`as-check${isDone ? ' on' : selected ? ' picked' : ''}`}><Icon name={selected || isDone ? 'pass-filled' : 'circle-large-outline'} /></span> : <Check row={row} />}
      title={marks ? <Hl text={row.title || UNTITLED} hits={marks.title} /> : row.title || UNTITLED}
      meta={meta}
      state={row.status === 'suggested' ? <Badge status="waiting" label="To review" /> : null}
      menu={!picking && <TaskMenuItems row={row} late={late > 0} onOpen={onOpen} />}
    />
  );
  if (picking) return <Swipe>{body}</Swipe>;
  if (isNote || isDone) return <Swipe onDelete={() => act.remove(row)}>{body}</Swipe>;
  return <Swipe onRight={() => act.done(row)} onLeft={() => act.snooze(row, later)} leftLabel={when(later, now)} onDelete={() => act.remove(row)}>{body}</Swipe>;
}
