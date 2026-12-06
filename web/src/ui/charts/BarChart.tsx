import { cssVars } from '../Layout';
import { Tooltip } from '../overlays/Tooltip';
import { cx } from '../util';
import { ChartEmpty, Legend } from './parts';

export type BarRow = { key: string; label: string; value: number; tip?: string };

// Signed horizontal bars around one zero line, gains and losses on either side, each with its signed value. With
// `onSelect` each row is a button that opens its key. `plain` is for amounts that are not gains or losses: no sign,
// one neutral colour.
export function BarChart({
  rows,
  format,
  label,
  onSelect,
  plain = false,
}: {
  rows: BarRow[];
  format: (n: number) => string;
  label: string;
  onSelect?: (key: string) => void;
  plain?: boolean;
}) {
  if (!rows.length) return <ChartEmpty />;
  const lo = Math.min(0, ...rows.map((r) => r.value)),
    hi = Math.max(0, ...rows.map((r) => r.value)),
    span = hi - lo || 1;
  const zero = (-lo / span) * 100;
  return (
    <div className="chart-bars" role="list" aria-label={label}>
      {rows.map((r) => (
        <BarLine key={r.key} r={r} text={format(r.value)} zero={zero} span={span} plain={plain} onSelect={onSelect} />
      ))}
    </div>
  );
}

function BarLine({
  r,
  text: value,
  zero,
  span,
  plain,
  onSelect,
}: {
  r: BarRow;
  text: string;
  zero: number;
  span: number;
  plain: boolean;
  onSelect?: (key: string) => void;
}) {
  const w = (Math.abs(r.value) / span) * 100;
  const tone = plain ? 0 : Math.sign(r.value);
  const text = tone > 0 ? `+${value}` : value;
  const pick = onSelect && (() => onSelect(r.key));
  return (
    <Tooltip text={`${r.tip ?? r.label}: ${text}`}>
      <div
        className={cx('chart-bars-row', pick && 'chart-bars-pick')}
        role="listitem"
        tabIndex={pick ? 0 : undefined}
        onClick={pick}
        onKeyDown={pick && ((e) => (e.key === 'Enter' || e.key === ' ') && pick())}
      >
        <span className="chart-bars-label">{r.label}</span>
        <span className="chart-bars-track">
          <span className="chart-bars-zero" style={cssVars({ '--ch-x': `${zero}%` })} />
          <span
            className={cx('chart-bars-bar', plain ? 'plain' : r.value < 0 ? 'neg' : 'pos')}
            style={cssVars({ '--ch-x': `${r.value < 0 ? zero - w : zero}%`, '--ch-w': `${w}%` })}
          />
        </span>
        <span className={cx('chart-num', tone === 1 && 'chart-gain', tone === -1 && 'chart-loss')}>{text}</span>
      </div>
    </Tooltip>
  );
}

export type PairRow = { key: string; label: string; values: (number | null)[] };

// Horizontal bars, one row per label with one thin bar per series (such as gross and net per month) from one zero baseline.
export function PairBars({
  rows,
  series,
  format,
  label,
}: {
  rows: PairRow[];
  series: { label: string; color: string }[];
  format: (n: number) => string;
  label: string;
}) {
  if (!rows.length) return <ChartEmpty />;
  const hi = Math.max(0, ...rows.flatMap((r) => r.values.map((v) => v ?? 0))) || 1;
  const text = (v: number | null) => (v === null ? '-' : format(v));
  return (
    <div className="chart-pairs">
      <Legend items={series.map((s) => ({ key: s.label, label: s.label, color: s.color }))} />
      <div className="chart-bars" role="list" aria-label={label}>
        {rows.map((r) => (
          <Tooltip
            key={r.key}
            text={`${r.label}: ${series.map((s, i) => `${s.label} ${text(r.values[i])}`).join(', ')}`}
          >
            <div className="chart-bars-row" role="listitem">
              <span className="chart-bars-label">{r.label}</span>
              <span className="chart-pairs-track">
                {series.map((s, i) => (
                  <span
                    key={s.label}
                    className="chart-pairs-bar"
                    style={cssVars({ '--ch-w': `${(Math.max(0, r.values[i] ?? 0) / hi) * 100}%`, '--ch-c': s.color })}
                  />
                ))}
              </span>
            </div>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
