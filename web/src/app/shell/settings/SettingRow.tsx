import type { ReactNode } from 'react';
import { cx } from '../../../ui/util';

// One setting: the label (and a dimmed hint) on the left, its value or control on the right. No box, no divider.
export function SettingRow({
  label,
  hint,
  value,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  value?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('st-row', className)}>
      <span className="st-text">
        <span className="st-label">{label}</span>
        {hint != null && <span className="st-hint">{hint}</span>}
      </span>
      {value != null && <span className="st-value">{value}</span>}
      {children}
    </div>
  );
}
