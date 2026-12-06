import { Fragment, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import {
  COLUMNS,
  COLUMN_ICON,
  COLUMN_LABEL,
  formatTokens,
  tokenChip,
  tokenTotal,
  type CardInfo,
  type Column,
  type Field,
} from '../../../../shared/board/board';
import { IconButton, Menu, MenuItem, MenuSeparator, Progress, Tile, Tooltip } from '../../ui';
import { Icon } from '../../ui/Icon';
import { cx } from '../../ui/util';
import type { Card } from './boardData';

export const stateIcon = (col: Column) => (
  <Icon name={COLUMN_ICON[col]} color={col === 'done' ? 'var(--ok)' : 'var(--fg-muted)'} />
);

export const PRIORITY = ['None', 'Low', 'Medium', 'High'];
const PRIORITY_ICON = ['circle-slash', 'arrow-down', 'dash', 'arrow-up'];
const META_ORDER: Field[] = ['priority', 'spec', 'tokens', 'pr', 'tags'];

export function MetaItem({ icon, children, warn }: { icon: string; children: ReactNode; warn?: boolean }) {
  return (
    <span className={cx('bd-meta-item', warn && 'bd-warn')}>
      <Icon name={icon} small />
      {children}
    </span>
  );
}

function metaItem(f: Field, card: Card, info: CardInfo | undefined, pr: ReactNode): ReactNode {
  const spec = info?.spec;
  if (f === 'priority' && card.priority)
    return <MetaItem icon={PRIORITY_ICON[card.priority]}>{PRIORITY[card.priority]}</MetaItem>;
  if (f === 'spec' && card.spec && spec && 'missing' in spec)
    return (
      <MetaItem icon="warning" warn>
        Spec not found
      </MetaItem>
    );
  if (f === 'spec' && card.spec && spec && !('missing' in spec))
    return (
      <span className="bd-meta-item">
        <Progress size="sm" value={spec.done} max={spec.total || 1} label="Spec tasks done" className="bd-progress" />
        {spec.done}/{spec.total}
      </span>
    );
  const chip = f === 'tokens' ? tokenChip(info ? tokenTotal(info.tokens) : null, card.est) : null;
  if (chip)
    return (
      <MetaItem icon="pulse" warn={chip.over}>
        {chip.text}
      </MetaItem>
    );
  if (f === 'pr' && pr) return pr;
  const tags = card.row.tags?.trim();
  if (f === 'tags' && tags) return <MetaItem icon="tag">{tags.split(/\s+/).join(' ')}</MetaItem>;
  return null;
}

// The meta row in the plan's fixed order (priority, spec progress, tokens, pull request, tags); null when empty.
function CardMeta({ card, info, fields, pr }: { card: Card; info?: CardInfo; fields: Field[]; pr?: ReactNode }) {
  const items = META_ORDER.filter((f) => fields.includes(f)).flatMap((f) => {
    const node = metaItem(f, card, info, pr);
    return node ? [<Fragment key={f}>{node}</Fragment>] : [];
  });
  return items.length ? <span className="bd-meta">{items}</span> : null;
}

export type CardMenuActions = {
  open: () => void;
  moveTo: (col: Column) => void;
  priority: (p: number) => void;
  drop: () => void;
  remove: () => void;
};

// The card menu. Move to and Priority switch the menu to their choices in place, as there are no submenus.
export function CardMenu({
  card,
  trigger,
  onClose,
  act,
}: {
  card: Card;
  trigger: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  act: CardMenuActions;
}) {
  const [mode, setMode] = useState<'main' | 'move' | 'priority'>('main');
  const run = (f: () => void) => () => {
    onClose();
    f();
  };
  return (
    <Menu trigger={trigger} onClose={onClose}>
      {mode === 'move' &&
        COLUMNS.map((c) => (
          <MenuItem key={c} icon={COLUMN_ICON[c]} disabled={c === card.column} onClick={run(() => act.moveTo(c))}>
            {COLUMN_LABEL[c]}
          </MenuItem>
        ))}
      {mode === 'priority' &&
        PRIORITY.map((p, i) => (
          <MenuItem
            key={p}
            icon={(card.priority ?? 0) === i ? 'check' : PRIORITY_ICON[i]}
            onClick={run(() => act.priority(i))}
          >
            {p}
          </MenuItem>
        ))}
      {mode === 'main' && (
        <>
          <MenuItem icon="edit" shortcut="Enter" onClick={run(act.open)}>
            Edit
          </MenuItem>
          <MenuItem icon="arrow-right" onClick={() => setMode('move')}>
            Move to
          </MenuItem>
          <MenuItem icon="arrow-up" onClick={() => setMode('priority')}>
            Priority
          </MenuItem>
          {card.column !== 'dropped' && (
            <MenuItem icon="circle-slash" onClick={run(act.drop)}>
              Drop
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem danger icon="trash" onClick={run(act.remove)}>
            Delete
          </MenuItem>
        </>
      )}
    </Menu>
  );
}

const created = (t: number) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });

// Context line (the repo), state icon and title, the meta row, and the optional Created footer.
export function CardFace({
  card,
  info,
  fields,
  context,
  pr,
}: {
  card: Card;
  info?: CardInfo;
  fields: Field[];
  context?: string;
  pr?: ReactNode;
}) {
  return (
    <>
      {context && <span className="bd-context">{context}</span>}
      <span className="bd-name">
        {stateIcon(card.column)}
        <Tooltip text={card.title} whenTruncated>
          <span className="bd-text">{card.title || 'Untitled'}</span>
        </Tooltip>
      </span>
      <CardMeta card={card} info={info} fields={fields} pr={pr} />
      {fields.includes('created') && <span className="bd-context bd-created">Created {created(card.made)}</span>}
    </>
  );
}

// A card on the ui Tile: the face, a More button over the top right on hover or focus, and its menu.
export function BoardItem({
  card,
  info,
  fields,
  context,
  pr,
  tabbable,
  dragging,
  line,
  menuOpen,
  setMenu,
  act,
  onKeyDown,
  onFocus,
  onPointerDown,
}: {
  card: Card;
  info?: CardInfo;
  fields: Field[];
  context?: string;
  pr?: ReactNode;
  tabbable: boolean;
  dragging: boolean;
  line?: 'before' | 'after';
  menuOpen: boolean;
  setMenu: (open: boolean) => void;
  act: CardMenuActions;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  onFocus: () => void;
  onPointerDown: (e: PointerEvent) => void;
}) {
  const more = useRef<HTMLButtonElement>(null);
  const tile = useRef<HTMLDivElement>(null);
  // Focus goes back to the card, not the More button the menu returns it to (the button is out of the tab order).
  const closeMenu = () => {
    setMenu(false);
    requestAnimationFrame(() => tile.current?.focus());
  };
  return (
    <Tile
      ref={tile}
      className={cx('bd-card', dragging && 'bd-slot', line && `bd-line-${line}`)}
      data-card={card.id}
      tabIndex={tabbable ? 0 : -1}
      aria-label={`${card.title}, ${COLUMN_LABEL[card.column]}`}
      onClick={(e) => {
        // Clicks in the card's own menu bubble here through React; only the tile itself opens the sheet.
        if (!(e.target as Element).closest('[role="menu"], .ui-tile-more')) act.open();
      }}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onPointerDown={onPointerDown}
      more={
        <IconButton
          ref={more}
          icon="kebab-horizontal"
          label="More"
          tabIndex={-1}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(e) => {
            e.stopPropagation();
            setMenu(!menuOpen);
          }}
        />
      }
    >
      <CardFace card={card} info={info} fields={fields} context={context} pr={pr} />
      {menuOpen && <CardMenu card={card} trigger={more} onClose={closeMenu} act={act} />}
    </Tile>
  );
}

// A column's or lane's token sums: used over estimated, or used alone; null when neither is known.
export const tokensMeta = (cards: Card[], info: Record<string, CardInfo>) => {
  const used = cards.reduce((n, c) => n + tokenTotal(info[c.id]?.tokens), 0);
  const est = cards.reduce((n, c) => n + (c.est ?? 0), 0);
  if (!used && !est) return null;
  return est ? `${formatTokens(used)} / ${formatTokens(est)}` : formatTokens(used);
};
