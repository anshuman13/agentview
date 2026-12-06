import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { COLUMN_LABEL, wip, type CardInfo, type Column, type Field } from '../../../../shared/board/board';
import { EmptyState, IconButton, Menu, MenuItem, SectionHeader, TextField } from '../../ui';
import { cx } from '../../ui/util';
import type { Drop } from '../gestures/drag';
import { BoardCardTile, stateIcon, tokensMeta, type CardMenuActions } from './BoardCard';
import type { Card } from './boardData';

export type CardHandlers = {
  act: (card: Card) => CardMenuActions;
  key: (card: Card, e: KeyboardEvent<HTMLDivElement>) => void;
  focus: (card: Card) => void;
  press: (card: Card) => (e: PointerEvent) => void;
  context: (card: Card) => string | undefined;
  pr: (card: Card) => ReactNode;
};

// What every column, lane and list section of one board shares.
export type BoardCtx = {
  info: Record<string, CardInfo>;
  fields: Field[];
  limits: Partial<Record<Column, number>>;
  over: Drop | null;
  dragging: string | null;
  active: string | null;
  menuFor: string | null;
  setMenuFor: (id: string | null) => void;
  adding: Column | null;
  setAdding: (col: Column | null) => void;
  add: (col: Column, title: string) => void;
  setLimit: (col: Column) => void;
  hide: (col: Column) => void;
  h: CardHandlers;
};

// The new card field on top of a column: Enter adds and stays open for the next, Escape or an empty blur closes.
export function AddField({ onAdd, onClose }: { onAdd: (title: string) => void; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const submit = () => {
    if (title.trim()) onAdd(title.trim());
    setTitle('');
  };
  return (
    <TextField
      autoFocus
      className="bd-add"
      aria-label="New card"
      placeholder="New card"
      value={title}
      maxLength={200}
      onChange={(e) => setTitle(e.target.value)}
      onBlur={() => {
        submit();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit();
        else if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    />
  );
}

// "+" and the column menu (Set limit, Hide column), shown on the header's hover or focus.
function ColumnActions({ col, x }: { col: Column; x: BoardCtx }) {
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const pick = (f: () => void) => () => {
    setMenu(false);
    f();
  };
  return (
    <>
      <IconButton icon="add" label={`Add a card to ${COLUMN_LABEL[col]}`} onClick={() => x.setAdding(col)} />
      <IconButton
        ref={more}
        icon="kebab-horizontal"
        label={`${COLUMN_LABEL[col]} column`}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu(!menu)}
      />
      {menu && (
        <Menu trigger={more} onClose={() => setMenu(false)}>
          <MenuItem icon="dashboard" onClick={pick(() => x.setLimit(col))}>
            Set limit
          </MenuItem>
          <MenuItem icon="eye-closed" onClick={pick(() => x.hide(col))}>
            Hide column
          </MenuItem>
        </Menu>
      )}
    </>
  );
}

// A column header: state icon and name, the count or "2 of 2" against the limit, the token sums, the actions.
export function ColumnHead({
  col,
  cards,
  x,
  open,
  onToggle,
}: {
  col: Column;
  cards: Card[];
  x: BoardCtx;
  open?: boolean;
  onToggle?: () => void;
}) {
  const count = wip(cards.length, x.limits[col]);
  const tokens = x.fields.includes('tokens') ? tokensMeta(cards, x.info) : null;
  const meta =
    count || tokens ? (
      <>
        {tokens && <span className="bd-sum">{tokens}</span>}
        {count && <span className={cx('bd-sum', count.over && 'bd-warn')}>{count.text}</span>}
      </>
    ) : undefined;
  return (
    <SectionHeader
      className="bd-col-sh"
      label={
        <span className="bd-col-label">
          {stateIcon(col)}
          {COLUMN_LABEL[col]}
        </span>
      }
      count={count ? undefined : cards.length || undefined}
      meta={meta}
      open={open}
      onToggle={onToggle}
      actions={<ColumnActions col={col} x={x} />}
    />
  );
}

// A column's cards with the drop line, the add field and the empty line; own scroll unless it sits in a lane.
export function CardStack({
  col,
  cards,
  dropKey,
  x,
  lane,
}: {
  col: Column;
  cards: Card[];
  dropKey: string;
  x: BoardCtx;
  lane?: boolean;
}) {
  // The drop line sits before the card at the drop index, or after the last one; the dragged card is not counted.
  const rest = cards.filter((c) => c.id !== x.dragging);
  const at = x.over?.section === dropKey ? x.over.index : -1;
  const lineOf = (c: Card): 'before' | 'after' | undefined => {
    const i = rest.indexOf(c);
    if (at < 0 || i < 0) return undefined;
    if (i === at) return 'before';
    return i === rest.length - 1 && at >= rest.length ? 'after' : undefined;
  };
  const tabbable = x.active && cards.some((c) => c.id === x.active) ? x.active : cards[0]?.id;
  const adding = !lane && x.adding === col;
  return (
    <div
      className={cx('bd-cards', lane && 'bd-lane-cards', at >= 0 && !rest.length && 'bd-line-empty')}
      role="list"
      aria-label={COLUMN_LABEL[col]}
      data-drop={dropKey}
      data-scroll-y={lane ? undefined : true}
    >
      {adding && <AddField onAdd={(t) => x.add(col, t)} onClose={() => x.setAdding(null)} />}
      {cards.map((c) => (
        <div role="listitem" key={c.id} className="bd-item">
          <BoardCardTile
            card={c}
            info={x.info[c.id]}
            fields={x.fields}
            context={x.h.context(c)}
            pr={x.h.pr(c)}
            tabbable={c.id === tabbable}
            dragging={c.id === x.dragging}
            line={lineOf(c)}
            menuOpen={x.menuFor === c.id}
            setMenu={(open) => x.setMenuFor(open ? c.id : null)}
            act={x.h.act(c)}
            onKeyDown={(e) => x.h.key(c, e)}
            onFocus={() => x.h.focus(c)}
            onPointerDown={x.h.press(c)}
          />
        </div>
      ))}
      {!cards.length && !adding && !lane && <EmptyState look="line" size="sm" title="No cards" />}
    </div>
  );
}

export function BoardColumn({ col, cards, x }: { col: Column; cards: Card[]; x: BoardCtx }) {
  return (
    <section className="bd-col" aria-label={COLUMN_LABEL[col]}>
      <ColumnHead col={col} cards={cards} x={x} />
      <CardStack col={col} cards={cards} dropKey={col} x={x} />
    </section>
  );
}
