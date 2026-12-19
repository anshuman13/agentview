import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { Icon } from './Icon';
import { Menu } from './overlays/Menu';
import { IconButton } from './Button';
import { Tooltip } from './overlays/Tooltip';
import { focusAfterRemoval, isTypeKey, typeAhead, useRovingFocus, useTypeahead } from './a11y';
import { cx } from './util';

const ROW = '.lr';

// The 16px twistie column: a chevron, a spinner while loading, or empty for a leaf (expanded null) so its icon lines
// up with its folder siblings. With onTwistie on the row, a click on the chevron toggles instead of clicking the row.
function Twistie({ expanded, loading }: { expanded: boolean | null; loading?: boolean }) {
  const name = loading ? 'loading' : expanded ? 'chevron-down' : 'chevron-right';
  return <span className="lr-twistie">{expanded !== null && <Icon name={name} spin={loading} small />}</span>;
}

export function ListRow({
  size = 'tree',
  oneLine,
  indent = 0,
  expanded,
  loading,
  onTwistie,
  icon,
  label,
  description,
  trailing,
  actions,
  menu,
  selected,
  tip,
  tipAlways,
  href,
  disabled,
  onClick: click,
  className,
  ref,
  ...rest
}: {
  ref?: Ref<HTMLDivElement>;
  size?: 'tree' | 'nav';
  // Keeps the row at one line, for windowed lists of fixed-height rows (file tree, commit graph); the label's
  // tooltip shows its whole text.
  oneLine?: boolean;
  indent?: number;
  expanded?: boolean | null;
  loading?: boolean;
  onTwistie?: () => void;
  icon?: string | ReactNode;
  label: ReactNode;
  description?: ReactNode;
  trailing?: ReactNode;
  actions?: ReactNode;
  menu?: ReactNode;
  selected?: boolean;
  tip?: string;
  tipAlways?: boolean;
  href?: string;
  disabled?: boolean;
  onClick?: (e: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) => void;
} & Omit<ComponentPropsWithoutRef<'div'>, 'onClick'>) {
  const act = disabled ? undefined : (click ?? (href ? () => window.open(href, '_blank', 'noreferrer') : undefined));
  const onClick =
    act && onTwistie
      ? (e: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) =>
          (e.target as Element).closest?.('.lr-twistie') ? onTwistie() : act(e)
      : act;
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    rest.onKeyDown?.(e);
    if (e.defaultPrevented || e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onClick?.(e);
    }
  };
  const self = useRef<HTMLDivElement>(null);
  const setSelf = (el: HTMLDivElement | null) => {
    self.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  };
  const more = useRef<HTMLButtonElement>(null);
  const point = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState<false | 'button' | { x: number; y: number }>(false);
  const acts = menu ? (
    <>
      {actions}
      <IconButton
        ref={more}
        icon="kebab-horizontal"
        label="More"
        aria-haspopup="menu"
        aria-expanded={!!open}
        onClick={() => setOpen(open ? false : 'button')}
      />
    </>
  ) : (
    actions
  );
  return (
    <div
      ref={setSelf}
      role="treeitem"
      tabIndex={-1}
      aria-selected={selected ?? false}
      aria-expanded={expanded ?? undefined}
      aria-disabled={disabled || undefined}
      {...rest}
      className={cx('lr', `lr-${size}`, oneLine && 'lr-one', selected && 'selected', className)}
      style={{ ...rest.style, '--lr-indent': indent } as CSSProperties}
      onClick={onClick}
      onKeyDown={key}
      onContextMenu={
        menu
          ? (e) => {
              e.preventDefault();
              e.currentTarget.focus();
              setOpen({ x: e.clientX + 2, y: e.clientY });
            }
          : rest.onContextMenu
      }
    >
      {expanded !== undefined && <Twistie expanded={expanded} loading={loading} />}
      {icon !== undefined && <span className="lr-icon">{typeof icon === 'string' ? <Icon name={icon} /> : icon}</span>}
      <span className="lr-text">
        <Tooltip
          text={tip ?? (typeof label === 'string' ? label : undefined)}
          whenTruncated={!tipAlways}
          describe={false}
        >
          <span className="lr-label">{label}</span>
        </Tooltip>
        {description != null && description !== false && (
          // A row with its own tip (a file's full path) shows it from a cut description too.
          <Tooltip text={tip} whenTruncated describe={false}>
            <span className="lr-desc">{description}</span>
          </Tooltip>
        )}
      </span>
      {(trailing != null || acts != null) && (
        <span className="lr-trail">
          {trailing != null && <span className="lr-rest">{trailing}</span>}
          {acts != null && (
            <span className="lr-acts" onClick={(e) => e.stopPropagation()}>
              {acts}
            </span>
          )}
        </span>
      )}
      {open && (
        <span
          className="lr-menu"
          onClick={(e) => {
            e.stopPropagation();
            if ((e.target as Element).closest('[role=menuitem]')) setOpen(false);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {typeof open === 'object' && <span ref={point} className="lr-point" style={{ left: open.x, top: open.y }} />}
          <Menu
            trigger={typeof open === 'object' ? self : more}
            anchor={typeof open === 'object' ? point : undefined}
            onClose={() => setOpen(false)}
          >
            {menu}
          </Menu>
        </span>
      )}
    </div>
  );
}

// The box around ListRows: role tree, one tab stop (the selected row, else the first), arrows, Home, End and
// type-ahead on the labels.
export function RowList({
  label,
  className,
  children,
  ...rest
}: { label: string; children?: ReactNode } & ComponentPropsWithoutRef<'div'>) {
  const box = useRef<HTMLDivElement>(null);
  const rove = useRovingFocus(box, ROW);
  const typed = useTypeahead();
  const rows = () => [...(box.current?.querySelectorAll<HTMLElement>(ROW) ?? [])];
  const stop = (to: HTMLElement | undefined) => {
    for (const r of rows()) r.tabIndex = r === to ? 0 : -1;
  };
  const focused = useRef<{ row: HTMLElement; at: number } | null>(null);
  useLayoutEffect(() => {
    const all = rows();
    const gone = focused.current;
    if (gone && !gone.row.isConnected) {
      focused.current = null;
      const lost = !document.activeElement || document.activeElement === document.body;
      const at = focusAfterRemoval(gone.at, all.length);
      if (lost && at >= 0) all[at].focus({ preventScroll: true });
      else if (lost && box.current) {
        box.current.tabIndex = -1;
        box.current.focus();
      }
    }
    if (!all.some((r) => r.tabIndex === 0)) stop(all.find((r) => r.classList.contains('selected')) ?? all[0]);
  });
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    rest.onKeyDown?.(e);
    if (!(e.target as HTMLElement).matches(ROW)) return;
    if (
      isTypeKey({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        isComposing: e.nativeEvent.isComposing,
      })
    ) {
      const all = rows();
      const next = typeAhead(
        all.map((r) => r.querySelector('.lr-label')?.textContent ?? ''),
        all.indexOf(e.target as HTMLElement),
        typed.push(e.key, e.timeStamp),
      );
      if (next >= 0) all[next].focus();
      return;
    }
    rove(e);
  };
  return (
    <div
      ref={box}
      role="tree"
      aria-label={label}
      {...rest}
      className={cx('lr-list', className)}
      onKeyDown={key}
      onFocus={(e) => {
        rest.onFocus?.(e);
        const row = e.target as HTMLElement;
        if (!row.matches(ROW)) return;
        stop(row);
        focused.current = { row, at: rows().indexOf(row) };
      }}
    >
      {children}
    </div>
  );
}
