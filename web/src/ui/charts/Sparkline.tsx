import { cx } from '../util';

// A small trend line with no axis, gain or loss by the period's direction, muted when unknown.
export function Sparkline({ closes, up }: { closes: number[]; up: boolean | null }) {
  if (closes.length < 2) return <span className="chart-spark" aria-hidden="true" />;
  const lo = Math.min(...closes),
    span = Math.max(...closes) - lo || 1;
  const d = closes
    .map(
      (c, i) =>
        `${i ? 'L' : 'M'}${((i / (closes.length - 1)) * 100).toFixed(2)},${(95 - ((c - lo) / span) * 90).toFixed(2)}`,
    )
    .join('');
  return (
    <svg
      className={cx('chart-spark', up === true && 'chart-gain', up === false && 'chart-loss')}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}
