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

// The new card field on top of a column: Enter adds and stays open for the next, Escape or an empty blur closes.
function AddField({ onAdd, onClose }: { onAdd: (title: string) => void; onClose: () => void }) {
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

export function BoardColumn({
  col,
  cards,
  limit,
  info,
  fields,
  dropKey,
  over,
  dragging,
  active,
  menuFor,
  setMenuFor,
  adding,
  setAdding,
  onAdd,
  onLimit,
  onHide,
  h,
}: {
  col: Column;
  cards: Card[];
  limit?: number;
  info: Record<string, CardInfo>;
  fields: Field[];
  dropKey: string;
  over: Drop | null;
  dragging: string | null;
  active: string | null;
  menuFor: string | null;
  setMenuFor: (id: string | null) => void;
  adding: boolean;
  setAdding: (on: boolean) => void;
  onAdd: (title: string) => void;
  onLimit: () => void;
  onHide: () => void;
  h: CardHandlers;
}) {
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const count = wip(cards.length, limit);
  const tokens = fields.includes('tokens') ? tokensMeta(cards, info) : null;
  // The drop line sits before the card at the drop index, or after the last one; the dragged card is not counted.
  const rest = cards.filter((c) => c.id !== dragging);
  const at = over?.section === dropKey ? over.index : -1;
  const lineOf = (c: Card): 'before' | 'after' | undefined => {
    const i = rest.indexOf(c);
    if (at < 0 || i < 0) return undefined;
    if (i === at) return 'before';
    return i === rest.length - 1 && at >= rest.length ? 'after' : undefined;
  };
  const tabbable = active && cards.some((c) => c.id === active) ? active : cards[0]?.id;
  const meta =
    count || tokens ? (
      <>
        {tokens && <span className="bd-sum">{tokens}</span>}
        {count && <span className={cx('bd-sum', count.over && 'bd-warn')}>{count.text}</span>}
      </>
    ) : undefined;
  return (
    <section className="bd-col" data-drop={dropKey} aria-label={COLUMN_LABEL[col]}>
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
        actions={
          <>
            <IconButton icon="add" label={`Add a card to ${COLUMN_LABEL[col]}`} onClick={() => setAdding(true)} />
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
                <MenuItem
                  icon="dashboard"
                  onClick={() => {
                    setMenu(false);
                    onLimit();
                  }}
                >
                  Set limit
                </MenuItem>
                <MenuItem
                  icon="eye-closed"
                  onClick={() => {
                    setMenu(false);
                    onHide();
                  }}
                >
                  Hide column
                </MenuItem>
              </Menu>
            )}
          </>
        }
      />
      <div className={cx('bd-cards', at >= 0 && !rest.length && 'bd-line-empty')} role="list" data-scroll-y>
        {adding && <AddField onAdd={onAdd} onClose={() => setAdding(false)} />}
        {cards.map((c) => (
          <div role="listitem" key={c.id} className="bd-item">
            <BoardCardTile
              card={c}
              info={info[c.id]}
              fields={fields}
              context={h.context(c)}
              pr={h.pr(c)}
              tabbable={c.id === tabbable}
              dragging={c.id === dragging}
              line={lineOf(c)}
              menuOpen={menuFor === c.id}
              setMenu={(open) => setMenuFor(open ? c.id : null)}
              act={h.act(c)}
              onKeyDown={(e) => h.key(c, e)}
              onFocus={() => h.focus(c)}
              onPointerDown={h.press(c)}
            />
          </div>
        ))}
        {!cards.length && !adding && <EmptyState look="line" size="sm" title="No cards" />}
      </div>
    </section>
  );
}
