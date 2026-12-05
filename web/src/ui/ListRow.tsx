import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Icon } from './Icon';
import { Tooltip } from './Tooltip';
import { isTypeKey, typeAhead, useRovingFocus, useTypeahead } from './a11y';
import { cx } from './util';

const ROW = '.lr';

// One line in a list: square and full width, 22px (tree) or 28px (nav). Twistie, a bare 16px icon, the label and a
// dimmed description on the same line, and a fixed trailing slot: `trailing` (a badge, status or count) at rest,
// `actions` in the same place on hover or keyboard focus, over the row colour so the label never reflows. The
// description truncates before the label. The whole row, actions included, is one hover and click target; Enter and
// Space click it. Put rows in a RowList for arrow keys, Home/End and type-ahead.
export function ListRow({ size = 'tree', indent = 0, expanded, icon, label, description, trailing, actions, selected, tip, onClick, className, ...rest }: {
  size?: 'tree' | 'nav';
  indent?: number;
  expanded?: boolean;
  icon?: string | ReactNode;
  label: ReactNode;
  description?: ReactNode;
  trailing?: ReactNode;
  actions?: ReactNode;
  selected?: boolean;
  tip?: string;
  onClick?: (e: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) => void;
} & Omit<ComponentPropsWithoutRef<'div'>, 'onClick'>) {
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    rest.onKeyDown?.(e);
    if (e.defaultPrevented || e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick?.(e); }
  };
  return (
    <div
      role="treeitem"
      tabIndex={-1}
      aria-selected={selected ?? false}
      aria-expanded={expanded}
      {...rest}
      className={cx('lr', `lr-${size}`, selected && 'selected', className)}
      style={{ ...rest.style, '--lr-indent': indent } as CSSProperties}
      onClick={onClick}
      onKeyDown={key}
    >
      {expanded !== undefined && <Icon name={expanded ? 'chevron-down' : 'chevron-right'} small />}
      {icon !== undefined && <span className="lr-icon">{typeof icon === 'string' ? <Icon name={icon} /> : icon}</span>}
      <Tooltip text={tip ?? (typeof label === 'string' ? label : undefined)} whenTruncated describe={false}><span className="lr-label">{label}</span></Tooltip>
      {description != null && description !== false && <span className="lr-desc">{description}</span>}
      {(trailing != null || actions != null) && (
        <span className="lr-trail">
          {trailing != null && <span className="lr-rest">{trailing}</span>}
          {actions != null && <span className="lr-acts" onClick={(e) => e.stopPropagation()}>{actions}</span>}
        </span>
      )}
    </div>
  );
}

// The box around ListRows: role tree, one tab stop (the selected row, else the first), arrows, Home, End and
// type-ahead on the labels.
export function RowList({ label, className, children, ...rest }: { label: string; children?: ReactNode } & ComponentPropsWithoutRef<'div'>) {
  const box = useRef<HTMLDivElement>(null);
  const rove = useRovingFocus(box, ROW);
  const typed = useTypeahead();
  const rows = () => [...(box.current?.querySelectorAll<HTMLElement>(ROW) ?? [])];
  const stop = (to: HTMLElement | undefined) => { for (const r of rows()) r.tabIndex = r === to ? 0 : -1; };
  useLayoutEffect(() => {
    const all = rows();
    if (!all.some((r) => r.tabIndex === 0)) stop(all.find((r) => r.classList.contains('selected')) ?? all[0]);
  });
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    rest.onKeyDown?.(e);
    if (!(e.target as HTMLElement).matches(ROW)) return;
    if (isTypeKey({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, isComposing: e.nativeEvent.isComposing })) {
      const all = rows();
      const next = typeAhead(all.map((r) => r.querySelector('.lr-label')?.textContent ?? ''), all.indexOf(e.target as HTMLElement), typed.push(e.key, e.timeStamp));
      if (next >= 0) all[next].focus();
      return;
    }
    rove(e);
  };
  return (
    <div ref={box} role="tree" aria-label={label} {...rest} className={cx('lr-list', className)} onKeyDown={key} onFocus={(e) => { rest.onFocus?.(e); if ((e.target as HTMLElement).matches(ROW)) stop(e.target as HTMLElement); }}>
      {children}
    </div>
  );
}
