import type { ReactNode } from 'react';
import { EmptyState } from '../EmptyState';
import { cssVars } from '../Layout';
import { cx } from '../util';

export function Swatch({ color }: { color: string }) {
  return <span className="chart-swatch" style={cssVars({ '--ch-c': color })} />;
}

export function Legend({ items }: { items: { key: string; label: string; color: string }[] }) {
  return (
    <div className="chart-legend">
      {items.map((s) => (
        <span key={s.key} className="chart-legend-item">
          <Swatch color={s.color} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

export function Axis({ dir, ends }: { dir: 'x' | 'y'; ends: [ReactNode, ReactNode] }) {
  return (
    <span className={cx('chart-axis', dir, dir === 'y' && 'chart-num')}>
      <span>{ends[0]}</span>
      <span>{ends[1]}</span>
    </span>
  );
}

export type TooltipRow = { key: string; color?: string; label?: ReactNode; value: ReactNode };

export function ChartTooltip({ x, title, rows }: { x: number; title: ReactNode; rows: TooltipRow[] }) {
  return (
    <div className={cx('chart-tooltip', x > 50 && 'left')} style={cssVars({ '--ch-x': `${x}%` })} role="status">
      <span className="chart-muted">{title}</span>
      {rows.map((r) => (
        <span key={r.key} className="chart-tooltip-row">
          {r.color && <Swatch color={r.color} />}
          {r.label && <span>{r.label}</span>}
          <span className="chart-num">{r.value}</span>
        </span>
      ))}
    </div>
  );
}

export function ChartEmpty({ text = 'Nothing to show' }: { text?: string }) {
  return <EmptyState look="line" title={text} />;
}

export function ChartLoading({ text = 'Loading' }: { text?: string }) {
  return (
    <div className="ui-empty-line" role="status" aria-busy="true">
      {text}
    </div>
  );
}
