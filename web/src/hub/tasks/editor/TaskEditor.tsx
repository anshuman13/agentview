import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTaskDraft } from './draft';
import { useAssistant } from '../../data';
import type { ItemRow } from '../../data/sync';
import { Button, IconButton, ListRow, SectionHeader, TextField, PageHeader } from '../../../ui';
import { fitHeight, keepEndInView, reveal } from '../../../ui/util';
import { useActions } from '../../useActions';
import { estimateMin, minutesText, suggestEstimate } from '../../data/tasks/plan';
import { historyOf, historyTime } from '../../data/history';
import { useFold } from '../../sections';
import { caretLine, RelatedStrip, RelatedToTask } from '../../Related';
import { noteView } from './taskChecklist';
import { md } from '../../../chat/transcript/md';
import { mountDiagramsIn } from '../../../chat/transcript/diagram/diagramMount';
import { Draft, Links } from '../TaskDraft';
import { TaskChecks } from './TaskChecks';
import { TaskChips } from './TaskChips';
import { TaskMoreMenu } from './TaskMoreMenu';
import { TaskTimeLog } from './TaskTimeLog';
import { closedMeta } from '../taskMeta';
import { maybeDone, notDonePatch } from '../../../../../shared/build/autoDone';
import { UNTITLED } from '../../../../../shared/util';

type Props = { row: ItemRow; onClose: () => void; onAsk: (r: ItemRow) => void };

// The open task is a page: title and notes save when they lose focus or the task closes.
export function TaskEditor({ row, onClose, onAsk }: Props) {
  const act = useActions();
  const { store, snap } = useAssistant();
  const draft = useTaskDraft(row, store);
  const { title, setTitle, text, setText, putTitle, putText, save } = draft;
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const suggested = useMemo(
    () =>
      row.status === 'open' && estimateMin(title) == null
        ? suggestEstimate(
            title,
            snap.items.filter((r) => !r.deleted && r.profile === row.profile),
          )
        : null,
    [row.status, row.profile, title, snap.items],
  );
  const view = noteView(text);
  const showArea = editing || !text.trim();
  const html = useMemo(() => (view ? (md.parse(view, { async: false }) as string) : ''), [view]);
  const notes = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (notes.current ? mountDiagramsIn(notes.current) : undefined), [html, showArea]);
  const editNotes = () => setEditing(true);
  const estimate = estimateMin(title);
  const spent = Number(row.spent) || 0;
  const who = row.people?.trim();
  const history = historyOf(row);
  const historyFold = useFold('task-history', false);
  const closed = closedMeta(row);
  const addEstimate = (n: number) => putTitle(`${title.trim()} ~${minutesText(n)}`);
  const then = (f: () => void) => () => {
    save();
    f();
    onClose();
  };
  useTaskEditorFocus(row, onClose, { titleRef, textRef, editing, showArea, title, text });

  return (
    <div className="wk narrow as-page">
      <PageHeader>
        <IconButton icon="arrow-left" label="Back" onClick={onClose} />
      </PageHeader>
      <div className="wk-scroll" ref={scroller}>
        <div className={`as-edit ${row.profile}`} data-no-swipe>
          <SectionHeader
            label={title.trim() || UNTITLED}
            meta={
              <span className="as-tt-actions">
                {row.status === 'done' && (
                  <Button small icon="check" onClick={() => act.reopen(row)}>
                    Not done
                  </Button>
                )}
                {row.status === 'dismissed' && (
                  <Button small icon="discard" onClick={() => act.restore(row)}>
                    Restore
                  </Button>
                )}
                {row.status !== 'done' && row.status !== 'dismissed' && maybeDone(row.tags, row.text) && (
                  <Button
                    small
                    icon="discard"
                    onClick={() => {
                      setText(notDonePatch(row.tags, text).text);
                      act.notDone(row, text);
                    }}
                  >
                    Not done
                  </Button>
                )}
                {row.status !== 'done' && row.status !== 'note' && row.status !== 'dismissed' && (
                  <Button
                    small
                    variant="primary"
                    icon="check"
                    onClick={then(() => {
                      act.done(row);
                    })}
                  >
                    Done
                  </Button>
                )}
                <TaskMoreMenu
                  row={row}
                  draft={draft}
                  suggested={suggested}
                  addEstimate={addEstimate}
                  then={then}
                  onAsk={onAsk}
                />
              </span>
            }
          />
          <TaskChips row={row} title={title} text={text} putText={putText} addEstimate={addEstimate} />
          <div className="as-tt-body">
            <div className="as-edit-top">
              <TextField
                bare
                multiline
                ref={titleRef}
                className="as-edit-title"
                rows={1}
                value={title}
                placeholder="Title"
                aria-label="Title"
                enterKeyHint="next"
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTyped((t) => t ?? '');
                }}
                onBlur={save}
                onFocus={reveal}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    textRef.current?.focus();
                  }
                }}
              />
            </div>
            {closed && (
              <div className="as-tt-fine">
                <span>{closed.text}</span>
                {closed.url && (
                  <a href={closed.url} target="_blank" rel="noreferrer">
                    Evidence
                  </a>
                )}
              </div>
            )}
            {showArea && (
              <TextField
                bare
                multiline
                ref={textRef}
                className="as-edit-text"
                rows={1}
                value={text}
                placeholder="Description"
                aria-label="Description"
                onChange={(e) => {
                  setText(e.target.value);
                  setTyped(caretLine(e.target));
                }}
                onFocus={(e) => {
                  setEditing(true);
                  reveal(e);
                }}
                onBlur={() => {
                  setEditing(false);
                  save();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    e.currentTarget.blur();
                  }
                }}
              />
            )}
            {!showArea && view && (
              <div
                ref={notes}
                className="as-edit-read md"
                role="button"
                tabIndex={0}
                aria-label="Edit description"
                onClick={(e) => {
                  if (!(e.target as HTMLElement).closest('a') && !getSelection()?.toString()) editNotes();
                }}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    editNotes();
                  }
                }}
                dangerouslySetInnerHTML={{ __html: html }}
              />
            )}
            <Links text={text} />
            {typed !== null && <RelatedStrip text={`${title}\n${typed}`} profile={row.profile} skip={row.id} />}
            {typed === null && <RelatedToTask row={row} />}
            <TaskChecks text={text} putText={putText} scroller={scroller} />
            {row.draft && row.source === 'slack' && (row.status === 'suggested' || row.status === 'open') && (
              <Draft row={row} store={store} onEdit={(d) => act.edit(row, { draft: d })} />
            )}
            {(who || estimate != null || spent > 0) && (
              <div className="as-tt-fine">
                {estimate != null && <span>~{minutesText(estimate)}</span>}
                {spent > 0 && <span>{minutesText(spent)} spent</span>}
                {who && <span>{who}</span>}
              </div>
            )}
            <TaskTimeLog row={row} />
            {history.length > 0 && (
              <section>
                <SectionHeader label="History" count={history.length} {...historyFold} />
                {historyFold.open && (
                  <div className="ov-fold">
                    <div className="as-tt-hist">
                      {history.map((h) => (
                        <ListRow size="nav" key={h.field} disabled label={h.title} description={historyTime(h.at)} />
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

type FocusTargets = {
  titleRef: RefObject<HTMLTextAreaElement | null>;
  textRef: RefObject<HTMLTextAreaElement | null>;
  editing: boolean;
  showArea: boolean;
  title: string;
  text: string;
};

function useTaskEditorFocus(
  row: ItemRow,
  onClose: () => void,
  { titleRef, textRef, editing, showArea, title, text }: FocusTargets,
) {
  useLayoutEffect(() => {
    fitHeight(titleRef.current);
    fitHeight(textRef.current);
    keepEndInView(textRef.current);
  }, [title, text, showArea]);
  useEffect(() => {
    const el = textRef.current;
    if (!editing || !el || document.activeElement === el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    keepEndInView(el);
  }, [editing]);
  // On desktop the title takes focus, so keys go to the task; the phone keeps its keyboard down until a tap.
  useEffect(() => {
    if (matchMedia('(hover: hover)').matches) titleRef.current?.focus({ preventScroll: true });
  }, []);
  // Closing by key or button puts focus back on the task's row.
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        const at = document.activeElement;
        if (!at || at === document.body)
          document.querySelector<HTMLElement>(`[data-row="${row.profile}${row.id}"]`)?.focus();
      });
    },
    [row.profile, row.id],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) onClose();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
}
