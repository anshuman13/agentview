import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  COLUMNS,
  COLUMN_LABEL,
  hiddenText,
  periodStart,
  repoName,
  viewCards,
  type BoardView,
  type Column,
} from '../../../../shared/board/board';
import { Button, cssVars, Dialog, EmptyState, ListRow, LoadingBar, SectionHeader, TextField } from '../../ui';
import { useSyncGate } from '../data';
import { useDrag, type Drop } from '../gestures/drag';
import { CodexHead } from '../CodexHead';
import { useMinute } from '../tasks/split';
import { useView } from '../view';
import { CardFace, stateIcon } from './BoardCard';
import { PrChip } from '../../app/boardChats';
import { BoardColumn, type BoardCtx, type CardHandlers } from './BoardColumn';
import { BoardLanes, LANE_SEP } from './BoardLanes';
import { BoardList } from './BoardList';
import { Display, RepoFilter } from './Display';
import { cx } from '../../ui/util';
import { cardPrs, useBoardActions, useBoardView, useCardInfo, useCards, type Card } from './boardData';
import { useStore } from '../../app/store';
import { CardSheet } from './CardSheet';
import { boardKey } from './boardKeys';
import '../../styles/features/board.css';

const RAIL = 'rail:';

// Hidden columns: a narrow rail at the right; a row shows its column again and takes drops.
function HiddenRail({
  cols,
  all,
  over,
  show,
}: {
  cols: Column[];
  all: Card[];
  over: string | null;
  show: (col: Column) => void;
}) {
  return (
    <aside className="bd-rail" aria-label="Hidden columns">
      <SectionHeader label="Hidden columns" />
      {cols.map((col) => (
        <div key={col} data-drop={RAIL + col} className={over === RAIL + col ? 'bd-rail-over' : undefined}>
          <ListRow
            size="nav"
            icon={stateIcon(col)}
            label={COLUMN_LABEL[col]}
            trailing={<span className="bd-sum">{all.filter((c) => c.column === col).length}</span>}
            tip={`Show ${COLUMN_LABEL[col]}`}
            onClick={() => show(col)}
            tabIndex={0}
          />
        </div>
      ))}
    </aside>
  );
}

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

// Where a drop lands: a column (with the lane's repo under rows by repo), or a hidden column in the rail at its end.
function dropTarget(d: Drop): { col: Column; index: number; repo?: string | null } | null {
  const rail = d.section.startsWith(RAIL);
  const [col, lane] = (rail ? d.section.slice(RAIL.length) : d.section).split(LANE_SEP) as [Column, string?];
  if (!COLUMNS.includes(col)) return null;
  return { col, index: rail ? Infinity : d.index, ...(lane !== undefined && { repo: lane || null }) };
}

type Shape = 'columns' | 'lanes' | 'list';
// Under 700px of pane width (beside an open chat) the board shows as the List; the saved layout stays as it is.
const NARROW = 700;
const shape = (view: BoardView, narrow: boolean): Shape =>
  narrow || view.layout === 'list' ? 'list' : view.rows === 'repo' ? 'lanes' : 'columns';

function usePaneUnder(ref: RefObject<HTMLElement | null>, px: number) {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const watch = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < px));
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref, px]);
  return narrow;
}

function BoardBody({
  shape,
  columns,
  shown,
  x,
}: {
  shape: Shape;
  columns: Record<Column, Card[]>;
  shown: Column[];
  x: BoardCtx;
}) {
  if (shape === 'list') return <BoardList columns={columns} shown={shown} x={x} />;
  if (shape === 'lanes') return <BoardLanes columns={columns} shown={shown} x={x} />;
  return shown.map((col) => <BoardColumn key={col} col={col} cards={columns[col]} x={x} />);
}

function EmptyBoard({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="bd-empty">
      <EmptyState
        icon="project"
        title="No cards yet"
        hint="Cards are the work you plan, from an idea to done"
        action={
          <Button icon="add" onClick={onAdd}>
            Add a card
          </Button>
        }
      />
    </div>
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
  const pane = useRef<HTMLDivElement>(null);
  const narrow = usePaneUnder(pane, NARROW);
  const live = useStore((s) => s.live);
  const [sheet, setSheet] = useState<string | null>(null);
  const [adding, setAdding] = useState<Column | null>(null);
  const [limitFor, setLimitFor] = useState<Column | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const { columns, hidden } = useMemo(() => viewCards(all, view, periodStart(view.period, now)), [all, view, now]);
  const shown = COLUMNS.filter((c) => !view.hidden.includes(c));
  const railCols = COLUMNS.filter((c) => view.hidden.includes(c));

  const dropAt = (card: Card, d: Drop) => {
    const to = dropTarget(d);
    if (to) act.move(card, to.col, to.index, true, to.repo);
  };
  const { drag, start } = useDrag<Card>(dropAt, scroller, 'card');

  const h: CardHandlers = {
    act: (card) => ({
      open: () => setSheet(card.id),
      moveTo: (col) => act.move(card, col, Infinity),
      priority: (p) => void act.edit(card, { priority: p || null }),
      drop: () => act.drop(card),
      remove: () => act.remove(card),
    }),
    key: (card, e) =>
      boardKey(card, e, { columns, shown, act, open: (c) => setSheet(c.id), menu: (c) => setMenuFor(c.id) }),
    focus: (card) => setActive(card.id),
    press: (card) => start(card, card.id, card.title),
    // The repo is the context line, left out when the lanes already say it.
    context: (card) =>
      view.fields.includes('repo') && view.rows !== 'repo' && card.repo ? repoName(card.repo) : undefined,
    pr: (card) => <PrChip prs={cardPrs(card.chats, live)} />,
  };

  const x: BoardCtx = {
    info,
    fields: view.fields,
    limits: view.limits,
    over: drag?.over ?? null,
    dragging: drag?.key ?? null,
    active,
    menuFor,
    setMenuFor,
    adding,
    setAdding,
    add: (col, title) => void act.add(col, title),
    setLimit: setLimitFor,
    hide: (col) => saveView({ hidden: [...view.hidden, col] }),
    h,
  };
  const repos = [...new Set(all.map((c) => c.repo).filter((r): r is string => !!r))].sort();
  const editing = sheet ? all.find((c) => c.id === sheet) : undefined;
  const empty = !all.length && !adding;
  return (
    <div className="wk bd" ref={pane}>
      <CodexHead
        title="Board"
        onMenu={onMenu}
        action={<Display view={view} save={saveView} compact={narrow} />}
        menu={<RepoFilter repos={repos} value={view.repo} onChange={(repo) => saveView({ repo })} />}
      />
      {gate.loading && <LoadingBar />}
      {empty && !gate.loading ? (
        <EmptyBoard onAdd={() => setAdding('ideas')} />
      ) : (
        <div className={cx('bd-scroll', `bd-scroll-${shape(view, narrow)}`)} ref={scroller}>
          <BoardBody shape={shape(view, narrow)} columns={columns} shown={shown} x={x} />
          {railCols.length > 0 && (
            <HiddenRail
              cols={railCols}
              all={all}
              over={drag?.over?.section ?? null}
              show={(col) => saveView({ hidden: view.hidden.filter((c) => c !== col) })}
            />
          )}
        </div>
      )}
      {hidden > 0 && (
        <div className="bd-hidden">
          <span>{hiddenText(hidden)}</span>
          <Button small variant="ghost" onClick={() => saveView({ period: 'all', repo: null })}>
            Show all
          </Button>
        </div>
      )}
      {drag && (
        <div className="bd-card bd-ghost" style={cssVars({ '--x': `${drag.x}px`, '--y': `${drag.y}px` })}>
          <CardFace card={drag.item} info={info[drag.item.id]} fields={view.fields} context={h.context(drag.item)} />
        </div>
      )}
      {editing && (
        <CardSheet
          card={editing}
          info={info[editing.id]}
          onSave={(patch) => act.save(editing, patch)}
          onClose={() => setSheet(null)}
        />
      )}
      {limitFor && (
        <LimitDialog
          col={limitFor}
          limit={view.limits[limitFor]}
          onSave={(n) => saveView({ limits: { ...view.limits, [limitFor]: n ?? undefined } })}
          onClose={() => setLimitFor(null)}
        />
      )}
    </div>
  );
}
