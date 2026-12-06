import type { ReactNode } from 'react';
import { ListRow, RowList } from '../ui';
import { cx } from '../ui/util';

export const toneOf = (n: number | null | undefined) =>
  cx(n != null && n > 0 && 'fn-up', n != null && n < 0 && 'fn-down');

// A finance list row: name, one meta line, the number trailing and an optional toned change after it.
export function ValueRow({
  label,
  meta,
  value,
  change,
  tone,
  chart,
  tip,
  actions,
  onClick,
}: {
  label: ReactNode;
  meta?: ReactNode;
  value?: ReactNode;
  change?: ReactNode;
  tone?: number | null;
  chart?: ReactNode;
  tip?: string;
  actions?: ReactNode;
  onClick?: () => void;
}) {
  return (
    <ListRow
      size="nav"
      label={label}
      description={meta || undefined}
      tip={tip}
      tipAlways={!!tip}
      actions={actions}
      trailing={
        value != null || change != null ? (
          <>
            {chart}
            {value != null && <span className="fn-num fn-value">{value}</span>}
            {change != null && <span className={cx('fn-num', toneOf(tone))}>{change}</span>}
          </>
        ) : undefined
      }
      onClick={onClick}
    />
  );
}

export function Rows({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <RowList label={label} className={cx('ui-group fn-rows', className)}>
      {children}
    </RowList>
  );
}
