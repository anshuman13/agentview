import type { ReactNode } from 'react';
import { Icon } from './Icon';
import { cx } from './util';

export const sectionCount = (n: number) => n || undefined;

export function SectionHeader({
  label,
  count,
  meta,
  actions,
  open,
  onToggle,
  className,
}: {
  label: ReactNode;
  count?: number | string;
  meta?: ReactNode;
  actions?: ReactNode;
  open?: boolean;
  onToggle?: () => void;
  className?: string;
}) {
  const head = (
    <>
      {onToggle && <Icon name={open ? 'chevron-down' : 'chevron-right'} small />}
      <span className="sh-label">{label}</span>
    </>
  );
  return (
    <div className={cx('sh', className)}>
      {onToggle ? (
        <button type="button" className="sh-head" aria-expanded={open} onClick={onToggle}>
          {head}
        </button>
      ) : (
        <div className="sh-head">{head}</div>
      )}
      {actions != null && <span className="sh-acts">{actions}</span>}
      {meta != null && <span className="sh-meta">{meta}</span>}
      {count != null && <span className="sh-count">{count}</span>}
    </div>
  );
}
