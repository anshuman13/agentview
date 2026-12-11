import { useId, useRef, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { nameHueVar } from '../../../shared/text/nameHue';
import { useRovingFocus } from './a11y';
import { Icon } from './Icon';
import { Tooltip } from './overlays/Tooltip';
import { cx } from './util';

// Data display: Tabs, Table, Avatar, Progress and Spinner (components/data.css).

export type TabItem = {
  id: string;
  label: ReactNode;
  icon?: ReactNode;
  // Names the tab when the label is only an icon, and shows as its title.
  title?: string;
  // Shows a close button inside the tab.
  onClose?: () => void;
  closeLabel?: string;
  // Unsaved: a dot stands in the close button until hover. Pinned: a pin button that runs onClose (unpin).
  dirty?: boolean;
  pinned?: boolean;
  // Extra handlers on the tab (drag, middle-click, context menu).
  attrs?: HTMLAttributes<HTMLDivElement>;
  className?: string;
};

export const tabId = (base: string, id: string) => `${base}-tab-${id}`;
export const tabPanelId = (base: string, id: string) => `${base}-panel-${id}`;

// A row of tabs: role="tablist" with one role="tab" per item, arrow keys, Home and End move between them
// (useRovingFocus) and select on focus. `bar` is the editor strip (closable, full height), `line` the quiet underline.
export function Tabs({
  items,
  value,
  onChange,
  label,
  variant = 'line',
  size = 'md',
  id,
  trailing,
  className,
  attrs,
}: {
  items: TabItem[];
  value: string | null;
  onChange: (id: string) => void;
  label: string;
  variant?: 'line' | 'bar';
  size?: 'sm' | 'md';
  // The base for tab and panel ids; TabPanel takes the same one.
  id?: string;
  // Tools after the tabs (the editor's chat toggle).
  trailing?: ReactNode;
  className?: string;
  // Handlers on the whole strip, such as a drop target.
  attrs?: HTMLAttributes<HTMLDivElement>;
}) {
  const auto = useId();
  const base = id ?? auto;
  const box = useRef<HTMLDivElement>(null);
  const rove = useRovingFocus(box, '[role="tab"]', { orientation: 'horizontal' });
  const onKeyDown = (e: KeyboardEvent) => {
    if (!rove(e)) return;
    const tab = (document.activeElement as HTMLElement | null)?.dataset.tab;
    if (tab) onChange(tab);
  };
  return (
    <div {...attrs} className={cx('ui-tabs', `ui-tabs-${variant}`, `ui-tabs-${size}`, className)}>
      <div ref={box} className="ui-tablist" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {items.map((t) => {
          const on = t.id === value;
          const tab = (
            <div
              {...t.attrs}
              key={t.id}
              id={tabId(base, t.id)}
              data-tab={t.id}
              role="tab"
              aria-selected={on}
              aria-controls={tabPanelId(base, t.id)}
              aria-label={t.title && !t.label ? t.title : undefined}
              tabIndex={on || (value === null && t === items[0]) ? 0 : -1}
              className={cx('ui-tab', on && 'on', t.className)}
              ref={on ? reveal : undefined}
              onClick={() => onChange(t.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onChange(t.id);
                }
              }}
            >
              {t.icon}
              {t.label && <span className="ui-tab-label">{t.label}</span>}
              {t.onClose && (
                <button
                  type="button"
                  className={cx('ui-tab-close', t.dirty && 'dirty', t.pinned && 'pinned')}
                  tabIndex={-1}
                  aria-label={t.closeLabel ?? 'Close'}
                  onClick={(e) => {
                    e.stopPropagation();
                    t.onClose?.();
                  }}
                >
                  <Icon name={t.pinned ? 'pinned' : 'close'} small />
                  {t.dirty && !t.pinned && <Icon name="circle-filled" small />}
                </button>
              )}
            </div>
          );
          return t.title && t.title !== t.label ? (
            <Tooltip key={t.id} text={t.title} placement="bottom" describe={!!t.label}>
              {tab}
            </Tooltip>
          ) : (
            tab
          );
        })}
      </div>
      {trailing && <div className="ui-tabs-trailing">{trailing}</div>}
    </div>
  );
}

const reveal = (el: HTMLElement | null) => el?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });

// The panel a tab controls: pass the Tabs `id` and the tab's id.
export function TabPanel({
  tabs,
  id,
  children,
  className,
}: {
  tabs: string;
  id: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="tabpanel"
      id={tabPanelId(tabs, id)}
      aria-labelledby={tabId(tabs, id)}
      className={cx('ui-tabpanel', className)}
    >
      {children}
    </div>
  );
}

export type TableColumn<R> = {
  key: string;
  header: ReactNode;
  align?: 'start' | 'end' | 'center';
  // 'fit' shrinks the column to its content on one line; 'fill' takes the room left.
  width?: 'fit' | 'fill';
  render?: (row: R) => ReactNode;
};

// Rows and columns with dividers only: header semibold with no fill, sticky; scrolls sideways when wide.
export function Table<R extends Record<string, unknown>>({
  columns,
  rows,
  rowKey,
  label,
  size = 'md',
  onRow,
  empty,
  className,
}: {
  columns: TableColumn<R>[];
  rows: R[];
  rowKey?: (row: R, i: number) => string;
  label?: string;
  size?: 'sm' | 'md';
  onRow?: (row: R) => void;
  // Shown in one full-width cell when there are no rows.
  empty?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('ui-table-wrap', className)}>
      <table className={cx('ui-table', `ui-table-${size}`, !!onRow && 'ui-table-press')} aria-label={label}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cx(c.align && `ui-align-${c.align}`, c.width && `ui-col-${c.width}`) || undefined}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && empty !== undefined ? (
            <tr>
              <td className="ui-table-empty" colSpan={columns.length}>
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((r, i) => (
              <tr key={rowKey ? rowKey(r, i) : i} onClick={onRow ? () => onRow(r) : undefined}>
                {columns.map((c) => (
                  <td key={c.key} className={cx(c.align && `ui-align-${c.align}`) || undefined}>
                    {c.render ? c.render(r) : String(r[c.key] ?? '')}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export const initials = (name: string) => {
  const words = name
    .trim()
    .split(/[\s._@-]+/)
    .filter(Boolean);
  if (!words.length) return '?';
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
};

// A person: their picture, else initials on their name hue (shared/text/nameHue, same on Android).
export function Avatar({
  name,
  src,
  size = 'md',
  className,
}: {
  name: string;
  src?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const cls = cx('ui-avatar', `ui-avatar-${size}`, className);
  if (src) return <img className={cls} src={src} alt={name} />;
  return (
    <span className={cls} role="img" aria-label={name} style={{ '--h': nameHueVar(name) } as CSSProperties}>
      {initials(name)}
    </span>
  );
}

// A bar: determinate with `value` (0 to max), indeterminate without.
export function Progress({
  value,
  max = 100,
  label,
  size = 'md',
  tone = 'accent',
  className,
}: {
  value?: number;
  max?: number;
  label: string;
  size?: 'sm' | 'md';
  tone?: 'accent' | 'ok' | 'neutral';
  className?: string;
}) {
  const known = value !== undefined;
  const pct = known ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div
      className={cx(
        'ui-progress',
        `ui-progress-${size}`,
        `ui-progress-${tone}`,
        !known && 'ui-progress-indeterminate',
        className,
      )}
      role="progressbar"
      aria-label={label}
      aria-valuemin={known ? 0 : undefined}
      aria-valuemax={known ? max : undefined}
      aria-valuenow={known ? value : undefined}
    >
      <span className="ui-progress-bar" style={known ? { inlineSize: `${pct}%` } : undefined} />
    </div>
  );
}

// A neutral spinner; still under reduced motion. With `label` it is a status of its own, else decoration.
export function Spinner({ size = 'md', label, className }: { size?: 'sm' | 'md'; label?: string; className?: string }) {
  return (
    <span
      className={cx('ui-spinner', `ui-spinner-${size}`, className)}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <Icon name="loading" spin />
    </span>
  );
}
