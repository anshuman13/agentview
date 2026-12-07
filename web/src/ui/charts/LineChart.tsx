import { useState, type PointerEvent } from 'react';
import { cssVars } from '../Layout';
import { Tooltip } from '../overlays/Tooltip';
import { cx } from '../util';
import { Axis, ChartEmpty, ChartTooltip, Legend, Swatch } from './parts';
import {
  areaPath,
  linePath,
  linePlot,
  nearestDay,
  shortDay,
  spreadLabels,
  valueOn,
  type ChartMarker,
  type LineSeries,
} from './plot';

function Triangle({ kind }: { kind: ChartMarker['kind'] }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d={kind === 'buy' ? 'M6 2 L10.5 10 L1.5 10 Z' : 'M6 10 L10.5 2 L1.5 2 Z'} />
    </svg>
  );
}

// A line over time. area fills under a single series (AreaChart); more series stay plain lines.
export function LineChart({
  series,
  markers = [],
  baseline,
  log = false,
  area = false,
  format,
  label,
}: {
  series: LineSeries[];
  markers?: ChartMarker[];
  baseline?: number;
  log?: boolean;
  area?: boolean;
  format: (n: number) => string;
  label: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const shown = series.filter((s) => s.points.length);
  const { days, lo, hi, x, y } = linePlot(shown, baseline, log);
  if (!days.length) return <ChartEmpty text="No values in this range" />;
  const named = shown.filter((s) => s.label);
  const legend = named.length > 3;
  const first = shown[0].points;
  const base = y(baseline ?? lo);
  const labelY = spreadLabels(
    named.map((s) => y(s.points[s.points.length - 1].value)),
    13,
    100,
  );
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(nearestDay(days, Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1)))));
  };
  return (
    <div className="chart-line">
      {legend && <Legend items={named.map((s) => ({ key: s.key, label: s.label ?? '', color: s.color }))} />}
      <div className="chart-plot">
        <div className="chart-area" onPointerMove={move} onPointerLeave={() => setHover(null)}>
          <svg className="chart-svg" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={label}>
            {area && shown.length === 1 && (
              <path className="fill" d={areaPath(first, x, y, base)} style={cssVars({ '--ch-c': shown[0].color })} />
            )}
            <line className="base" x1="0" x2="100" y1={base} y2={base} />
            {shown.map((s) => (
              <path key={s.key} d={linePath(s.points, x, y)} style={cssVars({ '--ch-c': s.color })} />
            ))}
            {hover && <line className="cross" x1={x(hover)} x2={x(hover)} y1="0" y2="100" />}
          </svg>
          {markers.map((m) => {
            const v = valueOn(first, m.day);
            return v === null ? null : (
              <Tooltip key={`${m.day}:${m.kind}:${m.label ?? ''}`} text={m.label}>
                <span
                  className={cx('chart-marker', m.kind)}
                  style={cssVars({ '--ch-x': `${x(m.day)}%`, '--ch-y': `${y(v)}%` })}
                >
                  <Triangle kind={m.kind} />
                </span>
              </Tooltip>
            );
          })}
          {hover && (
            <ChartTooltip
              x={x(hover)}
              title={shortDay(hover)}
              rows={shown.flatMap((s) => {
                const v = valueOn(s.points, hover);
                return v === null ? [] : [{ key: s.key, color: s.color, label: s.label, value: format(v) }];
              })}
            />
          )}
        </div>
        {!legend && named.length > 0 && (
          <div className="chart-ends">
            {named.map((s, i) => (
              <span key={s.key} className="chart-end-label" style={cssVars({ '--ch-y': `${labelY[i]}%` })}>
                <Swatch color={s.color} />
                {s.label}
              </span>
            ))}
          </div>
        )}
        <Axis dir="y" ends={[format(hi), format(lo)]} />
        <Axis dir="x" ends={[shortDay(days[0]), shortDay(days[days.length - 1])]} />
      </div>
    </div>
  );
}

export type CurvePoint = { label: string; values: (number | null)[] };

// Evenly spaced categories on x (e.g. VIX tenors), one line per value column; null values break nothing, they are skipped.
export function CurveChart({
  points,
  lines,
  format,
  label,
}: {
  points: CurvePoint[];
  lines: { label: string; color: string }[];
  format: (n: number) => string;
  label: string;
}) {
  const all = points.flatMap((p) => p.values).filter((v): v is number => v !== null);
  if (!all.length) return <ChartEmpty text="No values yet" />;
  const lo = Math.min(...all),
    hi = Math.max(...all),
    span = hi - lo || 1;
  const x = (i: number) => (points.length > 1 ? (i / (points.length - 1)) * 100 : 50);
  const y = (v: number) => 95 - ((v - lo) / span) * 90;
  const d = (col: number) =>
    points
      .flatMap((p, i) => {
        const v = p.values[col];
        return v === null ? [] : [`${x(i).toFixed(2)},${y(v).toFixed(2)}`];
      })
      .map((xy, i) => `${i ? 'L' : 'M'}${xy}`)
      .join('');
  return (
    <div className="chart-line">
      <div className="chart-plot">
        <div className="chart-area chart-curve">
          <svg className="chart-svg" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={label}>
            <line className="base" x1="0" x2="100" y1="95" y2="95" />
            {lines.map((l, col) => (
              <path key={l.label} className={cx(col > 0 && 'prev')} d={d(col)} style={cssVars({ '--ch-c': l.color })} />
            ))}
          </svg>
          {lines.map((l, col) => {
            const at = col === 0 ? points.length - 1 : 0,
              v = points[at]?.values[col];
            return v == null ? null : (
              <span
                key={l.label}
                className={cx('chart-end-label', col > 0 && 'start', y(v) < 30 && 'below')}
                style={cssVars({ '--ch-y': `${y(v)}%` })}
              >
                <Swatch color={l.color} />
                {l.label}
              </span>
            );
          })}
          {points.map((p, i) =>
            p.values[0] === null ? null : (
              <Tooltip key={p.label} text={`${p.label}: ${format(p.values[0])}`}>
                <span
                  className="chart-dot"
                  style={cssVars({ '--ch-x': `${x(i)}%`, '--ch-y': `${y(p.values[0])}%`, '--ch-c': lines[0].color })}
                />
              </Tooltip>
            ),
          )}
        </div>
        <Axis dir="y" ends={[format(hi), format(lo)]} />
      </div>
    </div>
  );
}
