import type { ComponentPropsWithRef, CSSProperties, ReactNode } from 'react';
import { areaVar } from '../../../shared/area';
import { Icon } from './Icon';
import { cx } from './util';


export function Panel({ title, action, padding = 'md', className, children, ...rest }: {
  title?: ReactNode;
  action?: ReactNode;
  padding?: 'sm' | 'md';
} & ComponentPropsWithRef<'section'>) {
  return (
    <section className={cx('ui-panel', `ui-panel-${padding}`, className)} {...rest}>
      {(title || action) && (
        <header className="ui-panel-head">
          {title && <h3 className="ui-panel-title">{title}</h3>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

// look="line" is the design language's empty state: one 13px muted line and at most one action (icon and hint unused).
export function EmptyState({ icon, area, title, hint, action, size = 'md', look }: {
  look?: 'line';
  icon?: string;
  area?: string;
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  size?: 'sm' | 'md';
}) {
  if (look === 'line') return <div className="ui-empty-line">{title}{action}</div>;
  const hue = area ? areaVar(area) : null;
  return (
    <div className={cx('ui-empty', `ui-empty-${size}`)}>
      {icon && <span className={cx('ui-empty-icon', !!hue && 'tint')} style={hue ? { '--h': hue } as CSSProperties : undefined}><Icon name={icon} /></span>}
      <div className="ui-empty-title">{title}</div>
      {hint && <div className="ui-empty-hint">{hint}</div>}
      {action}
    </div>
  );
}

// A pill search box above a list; Escape clears it.
export function SearchBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label className="page-search">
      <Icon name="search" small />
      <input type="search" enterKeyHint="search" value={value} placeholder={label} aria-label={label} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onChange('')} />
    </label>
  );
}
