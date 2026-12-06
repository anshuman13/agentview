import type { ReactNode } from 'react';
import { cx } from '../util';

export type KeyValueItem = { label: string; value: ReactNode; tone?: 'gain' | 'loss' | 'muted' };

// Facts as label and value rows, one per line, values right-aligned with tabular figures (components/data.css `.kv`).
export function KeyValueList({
  items,
  label,
  className,
}: {
  items: KeyValueItem[];
  label?: string;
  className?: string;
}) {
  return (
    <dl className={cx('kv', className)} aria-label={label}>
      {items.map((it) => (
        <div key={it.label} className="kv-row">
          <dt className="kv-label">{it.label}</dt>
          <dd className={cx('kv-value', it.tone && `kv-${it.tone}`)}>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}
