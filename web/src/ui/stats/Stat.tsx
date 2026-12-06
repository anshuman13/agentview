import type { ReactNode } from 'react';
import { cssVars } from '../Layout';
import { cx } from '../util';
import { meterState, type StatChange, type StatTone } from './rules';

// One number with its label and the change that explains it (components/data.css `.st`). The change carries a sign
// or a word, so colour is never the only signal; build it with statChange or pass your own text and tone. `tone` colours
// the value itself, for a number that is a gain or loss on its own.
export function StatTile({
  label,
  value,
  change,
  note,
  tone,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  change?: StatChange | null;
  tone?: StatTone;
  note?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('st', className)}>
      <span className="st-label">{label}</span>
      <span className={cx('st-value', tone && `st-${tone}`)}>{value}</span>
      {(change?.text || note != null) && (
        <span className="st-meta">
          {change?.text && <span className={`st-change st-${change.tone}`}>{change.text}</span>}
          {note != null && <span className="st-note">{note}</span>}
        </span>
      )}
    </div>
  );
}

// A value against a limit: label and amount on one line, the bar, then one muted meta line (the reset time). The bar
// turns --warn from 90% of the limit (or `near`) and --err at it; `mark` draws a thin line at that value (a pace or soft
// limit).
export function Meter({
  label,
  value,
  limit = 100,
  amount,
  meta,
  mark,
  near,
  className,
}: {
  label: string;
  value: number;
  limit?: number;
  amount?: ReactNode;
  meta?: ReactNode;
  mark?: number;
  near?: number;
  className?: string;
}) {
  const { fraction, state } = meterState(value, limit, near);
  const markAt = mark == null ? null : meterState(mark, limit).fraction;
  return (
    <div className={cx('mt', `mt-${state}`, className)}>
      <span className="mt-line">
        <span className="mt-label">{label}</span>
        <span className="mt-amount">{amount ?? `${Math.round(fraction * 100)}%`}</span>
      </span>
      <span
        className="mt-track"
        role="meter"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={limit}
        style={cssVars({
          '--mt-fill': `${fraction * 100}%`,
          ...(markAt == null ? {} : { '--mt-mark': `${markAt * 100}%` }),
        })}
      >
        <span className="mt-fill" />
        {markAt != null && <span className="mt-mark" />}
      </span>
      {meta != null && <span className="mt-meta">{meta}</span>}
    </div>
  );
}
