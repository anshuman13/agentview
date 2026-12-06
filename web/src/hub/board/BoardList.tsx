import { useRef, useState } from 'react';
import { COLUMN_LABEL, repoName, tokenChip, tokenTotal, type Column } from '../../../../shared/board/board';
import { EmptyState, IconButton, ListRow, RowList } from '../../ui';
import { cx } from '../../ui/util';
import { CardMenu, stateIcon } from './BoardCard';
import { AddField, ColumnHead, type BoardCtx } from './BoardColumn';
import type { Card } from './boardData';

// One card as a 28px nav row: state icon, title, repo, tokens at rest and More on hover.
function CardRow({
  card,
  x,
  tabbable,
  line,
}: {
  card: Card;
  x: BoardCtx;
  tabbable: boolean;
  line?: 'before' | 'after';
}) {
  const more = useRef<HTMLButtonElement>(null);
  const info = x.info[card.id];
  const chip = x.fields.includes('tokens') ? tokenChip(info ? tokenTotal(info.tokens) : null, card.est) : null;
  const open = x.menuFor === card.id;
  const act = x.h.act(card);
  return (
    <ListRow
      size="nav"
      className={cx('bd-row', card.id === x.dragging && 'bd-slot', line && `bd-line-${line}`)}
      data-card={card.id}
      tabIndex={tabbable ? 0 : -1}
      icon={stateIcon(card.column)}
      label={card.title || 'Untitled'}
      tip={card.title}
      description={x.fields.includes('repo') && card.repo ? repoName(card.repo) : undefined}
      trailing={chip ? <span className={cx('bd-sum', chip.over && 'bd-warn')}>{chip.text}</span> : undefined}
      actions={
        <IconButton
          ref={more}
          icon="kebab-horizontal"
          label="More"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation();
            x.setMenuFor(open ? null : card.id);
          }}
        />
      }
      menu={open && <CardMenu card={card} trigger={more} onClose={() => x.setMenuFor(null)} act={act} />}
      onClick={(e) => {
        if (!(e.target as Element).closest('[role="menu"]')) act.open();
      }}
      onKeyDown={(e) => x.h.key(card, e)}
      onFocus={() => x.h.focus(card)}
      onPointerDown={x.h.press(card)}
    />
  );
}

// The List layout: a folding section per shown column, one row per card; rows drag between sections.
export function BoardList({ columns, shown, x }: { columns: Record<Column, Card[]>; shown: Column[]; x: BoardCtx }) {
  const [closed, setClosed] = useState<Column[]>([]);
  return (
    <div className="bd-list">
      {shown.map((col) => {
        const cards = columns[col];
        const open = !closed.includes(col);
        const rest = cards.filter((c) => c.id !== x.dragging);
        const at = x.over?.section === col ? x.over.index : -1;
        const tabbable = x.active && cards.some((c) => c.id === x.active) ? x.active : cards[0]?.id;
        return (
          <section key={col} className="bd-list-sec" data-drop={col} aria-label={COLUMN_LABEL[col]}>
            <ColumnHead
              col={col}
              cards={cards}
              x={x}
              open={open}
              onToggle={() => setClosed(open ? [...closed, col] : closed.filter((c) => c !== col))}
            />
            {open && (
              <RowList label={COLUMN_LABEL[col]} className={cx(at >= 0 && !rest.length && 'bd-line-empty')}>
                {x.adding === col && <AddField onAdd={(t) => x.add(col, t)} onClose={() => x.setAdding(null)} />}
                {cards.map((c) => {
                  const i = rest.indexOf(c);
                  const line =
                    at < 0 || i < 0
                      ? undefined
                      : i === at
                        ? 'before'
                        : i === rest.length - 1 && at >= rest.length
                          ? 'after'
                          : undefined;
                  return <CardRow key={c.id} card={c} x={x} tabbable={c.id === tabbable} line={line} />;
                })}
                {!cards.length && x.adding !== col && <EmptyState look="line" size="sm" title="No cards" />}
              </RowList>
            )}
          </section>
        );
      })}
    </div>
  );
}
