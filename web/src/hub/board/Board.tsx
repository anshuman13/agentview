import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  COLUMNS,
  COLUMN_LABEL,
  hiddenText,
  periodStart,
  repoName,
  viewCards,
  type Column,
} from '../../../../shared/board/board';
import { Button, cssVars, Dialog, EmptyState, ListRow, LoadingBar, SectionHeader, TextField } from '../../ui';
import { useSyncGate } from '../data';
import { useDrag, type Drop } from '../gestures/drag';
import { CodexHead } from '../CodexHead';
import { useMinute } from '../tasks/split';
import { useView } from '../view';
import { CardFace, stateIcon } from './BoardCard';
import { BoardColumn, type CardHandlers } from './BoardColumn';
import { useBoardActions, useBoardView, useCardInfo, useCards, type Card } from './boardData';
import { CardSheet } from './CardSheet';
import '../../styles/features/board.css';

const RAIL = 'rail:';

const focusCard = (id: string) =>
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`)?.focus());

// A column's limit, typed as a whole number; blank clears it.
function LimitDialog({
  col,
  limit,
  onSave,
  onClose,
}: {
  col: Column;
  limit?: number;
  onSave: (n: number | null) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(limit ? String(limit) : '');
  const n = text.trim() ? Number(text) : null;
  const bad = n !== null && !(Number.isInteger(n) && n > 0);
  const save = (done: () => void) => {
    if (bad) return;
    onSave(n);
    done();
  };
  return (
    <Dialog
      size="sm"
      title={`${COLUMN_LABEL[col]} limit`}
      onClose={onClose}
      actions={(done) => (
        <>
          <Button onClick={done}>Cancel</Button>
          <Button variant="primary" disabled={bad} onClick={() => save(done)}>
            Save
          </Button>
        </>
      )}
    >
      <TextField
        autoFocus
        label="Cards at most"
        hint="Leave empty for no limit"
        inputMode="numeric"
        value={text}
        error={bad ? 'Write a whole number above 0' : undefined}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && save(onClose)}
      />
    </Dialog>
  );
}

export function BoardPage({ onMenu }: { onMenu: () => void }) {
  const { filter } = useView();
  const gate = useSyncGate();
  const now = useMinute();
  const all = useCards(filter);
  const [view, saveView] = useBoardView();
  const info = useCardInfo(all);
  const act = useBoardActions(view, all, filter);
  const scroller = useRef<HTMLDivElement>(null);
  const [sheet, setSheet] = useState<string | null>(null);
  const [adding, setAdding] = useState<Column | null>(null);
  const [limitFor, setLimitFor] = useState<Column | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const { columns, hidden } = useMemo(() => viewCards(all, view, periodStart(view.period, now)), [all, view, now]);
  const shown = COLUMNS.filter((c) => !view.hidden.includes(c));
  const railCols = COLUMNS.filter((c) => view.hidden.includes(c));

  const dropAt = (card: Card, d: Drop) => {
    const col = (d.section.startsWith(RAIL) ? d.section.slice(RAIL.length) : d.section) as Column;
    if (COLUMNS.includes(col)) act.move(card, col, d.section.startsWith(RAIL) ? Infinity : d.index);
  };
  const { drag, start } = useDrag<Card>(dropAt, scroller, 'card');

  const moveBy = (card: Card, dx: number, dy: number) => {
    const list = columns[card.column];
    const i = list.indexOf(card);
    if (dy) act.move(card, card.column, Math.max(0, i + dy), false);
    else {
      const to = shown[shown.indexOf(card.column) + dx];
      if (to) act.move(card, to, Math.min(i, columns[to].length));
    }
    focusCard(card.id);
  };

  // Up and Down within a column, Left and Right to the nearest card of the next column that has one.
  const focusBy = (card: Card, dx: number, dy: number) => {
    const list = columns[card.column];
    const i = list.indexOf(card);
    if (dy) {
      const next = list[i + dy];
      if (next) focusCard(next.id);
      return;
    }
    for (let c = shown.indexOf(card.column) + dx; c >= 0 && c < shown.length; c += dx) {
      const other = columns[shown[c]];
      if (other.length) return focusCard(other[Math.min(i, other.length - 1)].id);
    }
  };

  const ARROWS: Record<string, [number, number]> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  };

  const h: CardHandlers = {
    act: (card) => ({
      open: () => setSheet(card.id),
      moveTo: (col) => act.move(card, col, Infinity),
      priority: (p) => void act.edit(card, { priority: p || null }),
      drop: () => act.drop(card),
      remove: () => act.remove(card),
    }),
    key: (card, e: KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      const arrow = ARROWS[e.key];
      if (e.key === 'Enter') setSheet(card.id);
      else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) setMenuFor(card.id);
      else if (arrow && e.altKey) moveBy(card, ...arrow);
      else if (arrow) focusBy(card, ...arrow);
      else return;
      e.preventDefault();
    },
    focus: (card) => setActive(card.id),
    press: (card) => start(card, card.id, card.title),
    context: (card) => (view.fields.includes('repo') && card.repo ? repoName(card.repo) : undefined),
    pr: () => null,
  };

  const editing = sheet ? all.find((c) => c.id === sheet) : undefined;
  const empty = !all.length && !adding;
  const rest = hidden > 0;
  return (
    <div className="wk bd">
      <CodexHead title="Board" onMenu={onMenu} />
      {gate.loading && <LoadingBar />}
      {empty && !gate.loading ? (
        <div className="bd-empty">
          <EmptyState
            icon="project"
            title="No cards yet"
            hint="Cards are the work you plan, from an idea to done"
            action={
              <Button icon="add" onClick={() => setAdding('ideas')}>
                Add a card
              </Button>
            }
          />
        </div>
      ) : (
        <div className="bd-scroll" ref={scroller}>
          {shown.map((col) => (
            <BoardColumn
              key={col}
              col={col}
              cards={columns[col]}
              limit={view.limits[col]}
              info={info}
              fields={view.fields}
              dropKey={col}
              over={drag?.over ?? null}
              dragging={drag?.key ?? null}
              active={active}
              menuFor={menuFor}
              setMenuFor={setMenuFor}
              adding={adding === col}
              setAdding={(on) => setAdding(on ? col : null)}
              onAdd={(title) => void act.add(col, title)}
              onLimit={() => setLimitFor(col)}
              onHide={() => saveView({ hidden: [...view.hidden, col] })}
              h={h}
            />
          ))}
          {railCols.length > 0 && (
            <aside className="bd-rail" aria-label="Hidden columns">
              <SectionHeader label="Hidden columns" />
              {railCols.map((col) => (
                <div
                  key={col}
                  data-drop={RAIL + col}
                  className={drag?.over?.section === RAIL + col ? 'bd-rail-over' : undefined}
                >
                  <ListRow
                    size="nav"
                    icon={stateIcon(col)}
                    label={COLUMN_LABEL[col]}
                    trailing={<span className="bd-sum">{all.filter((c) => c.column === col).length}</span>}
                    tip={`Show ${COLUMN_LABEL[col]}`}
                    onClick={() => saveView({ hidden: view.hidden.filter((c) => c !== col) })}
                    tabIndex={0}
                  />
                </div>
              ))}
            </aside>
          )}
        </div>
      )}
      {rest ? (
        <div className="bd-hidden">
          <span>{hiddenText(hidden)}</span>
          <Button small variant="ghost" onClick={() => saveView({ period: 'all', repo: null })}>
            Show all
          </Button>
        </div>
      ) : null}
      {drag && (
        <div className="bd-card bd-ghost" style={cssVars({ '--x': `${drag.x}px`, '--y': `${drag.y}px` })}>
          <CardFace card={drag.item} info={info[drag.item.id]} fields={view.fields} context={h.context(drag.item)} />
        </div>
      )}
      {editing && (
        <CardSheet
          card={editing}
          info={info[editing.id]}
          onSave={({ board, ...patch }) => {
            if (board && board !== editing.column) act.move(editing, board as Column, Infinity);
            void act.edit(editing, patch);
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {limitFor && (
        <LimitDialog
          col={limitFor}
          limit={view.limits[limitFor]}
          onSave={(n) => {
            const limits = { ...view.limits };
            if (n) limits[limitFor] = n;
            else delete limits[limitFor];
            saveView({ limits });
          }}
          onClose={() => setLimitFor(null)}
        />
      )}
    </div>
  );
}
