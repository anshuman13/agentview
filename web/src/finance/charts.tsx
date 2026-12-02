import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Share } from '../../../shared/finance';
import { treemap, type Rect } from '../../../shared/world';
import { cx } from '../ui/util';

export const chartColor = (i: number) => (i < 6 ? `var(--chart-${i + 1})` : 'var(--fg-muted)');

export type LinePoint = { day: string; value: number };
export type LineSeries = { key: string; label?: string; color: string; points: LinePoint[] };
export type ChartMarker = { day: string; kind: 'buy' | 'sell'; label?: string };

const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const shortDay = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

// On log, equal vertical distances are equal percentage moves; a series with a value at or below zero stays linear.
export function linePlot(series: LineSeries[], baseline?: number, log = false) {
  const pts = series.flatMap((s) => s.points);
  const days = [...new Set(pts.map((p) => p.day))].sort();
  const values = pts.map((p) => p.value).concat(baseline === undefined ? [] : [baseline]);
  const lo = Math.min(...values), hi = Math.max(...values);
  const f = log && lo > 0 ? Math.log : (v: number) => v;
  const flo = f(lo), span = f(hi) - flo || 1;
  const t0 = days.length ? dayMs(days[0]) : 0, tSpan = days.length > 1 ? dayMs(days[days.length - 1]) - t0 : 0;
  const x = (day: string) => (tSpan ? ((dayMs(day) - t0) / tSpan) * 100 : 50);
  const y = (v: number) => 95 - ((f(v) - flo) / span) * 90;
  return { days, lo, hi, x, y };
}

// Moves label positions apart so neighbours are at least gap apart, keeping each within 0..max and the input order.
export function spreadLabels(ys: number[], gap: number, max: number): number[] {
  const order = ys.map((_, i) => i).sort((a, b) => ys[a] - ys[b]);
  const p = order.map((i) => ys[i]);
  for (let k = 1; k < p.length; k++) p[k] = Math.max(p[k], p[k - 1] + gap);
  for (let k = p.length - 1; k >= 0; k--) p[k] = Math.max(0, Math.min(p[k], k < p.length - 1 ? p[k + 1] - gap : max));
  const out = [...ys];
  order.forEach((i, k) => (out[i] = p[k]));
  return out;
}

export function valueOn(points: LinePoint[], day: string): number | null {
  let v: number | null = null;
  for (const p of points) { if (p.day > day) break; v = p.value; }
  return v;
}

export function nearestDay(days: string[], frac: number): string | null {
  if (!days.length) return null;
  const t0 = dayMs(days[0]), t = t0 + frac * (dayMs(days[days.length - 1]) - t0);
  return days.reduce((best, d) => (Math.abs(dayMs(d) - t) < Math.abs(dayMs(best) - t) ? d : best));
}

const path = (points: LinePoint[], x: (d: string) => number, y: (v: number) => number) => {
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.day).toFixed(2)},${y(p.value).toFixed(2)}`).join('');
  return points.length > 1 ? d : `${d}l0.01,0`;
};

function Triangle({ kind }: { kind: ChartMarker['kind'] }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d={kind === 'buy' ? 'M6 2 L10.5 10 L1.5 10 Z' : 'M6 10 L10.5 2 L1.5 2 Z'} />
    </svg>
  );
}

export function LineChart({ series, markers = [], baseline, log = false, format, label }: { series: LineSeries[]; markers?: ChartMarker[]; baseline?: number; log?: boolean; format: (n: number) => string; label: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const shown = series.filter((s) => s.points.length);
  const { days, lo, hi, x, y } = linePlot(shown, baseline, log);
  if (!days.length) return <div className="fn-note fn-empty">No values in this range</div>;
  const named = shown.filter((s) => s.label);
  const legend = named.length > 3;
  const first = shown[0].points;
  const labelY = spreadLabels(named.map((s) => y(s.points[s.points.length - 1].value)), 13, 100);
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(nearestDay(days, Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1)))));
  };
  return (
    <div className="fn-lc">
      {legend && (
        <div className="fn-legend">
          {named.map((s) => <span key={s.key} className="fn-legend-item"><span className="fn-swatch" style={{ background: s.color }} />{s.label}</span>)}
        </div>
      )}
      <div className="fn-plot">
        <div className="fn-lc-area" onPointerMove={move} onPointerLeave={() => setHover(null)}>
          <svg className="fn-line" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={label}>
            <line className="base" x1="0" x2="100" y1={y(baseline ?? lo)} y2={y(baseline ?? lo)} />
            {shown.map((s) => <path key={s.key} d={path(s.points, x, y)} style={{ stroke: s.color }} />)}
            {hover && <line className="cross" x1={x(hover)} x2={x(hover)} y1="0" y2="100" />}
          </svg>
          {markers.map((m, i) => {
            const v = valueOn(first, m.day);
            return v === null ? null : (
              <span key={`${m.day}:${i}`} className={cx('fn-marker', m.kind)} style={{ left: `${x(m.day)}%`, top: `${y(v)}%` }} title={m.label}>
                <Triangle kind={m.kind} />
              </span>
            );
          })}
          {!legend && named.map((s, i) => (
            <span key={s.key} className="fn-end-label" style={{ top: `${labelY[i]}%` }}>
              <span className="fn-swatch" style={{ background: s.color }} />{s.label}
            </span>
          ))}
          {hover && (
            <div className={cx('fn-readout', x(hover) > 50 && 'left')} style={{ left: `${x(hover)}%` }} role="status">
              <span className="fn-note">{shortDay(hover)}</span>
              {shown.map((s) => {
                const v = valueOn(s.points, hover);
                return v === null ? null : <span key={s.key} className="fn-readout-row"><span className="fn-swatch" style={{ background: s.color }} />{s.label && <span>{s.label}</span>}<span className="fn-num">{format(v)}</span></span>;
              })}
            </div>
          )}
        </div>
        <span className="fn-axis fn-num"><span>{format(hi)}</span><span>{format(lo)}</span></span>
      </div>
      <span className="fn-dates fn-note"><span>{shortDay(days[0])}</span><span>{shortDay(days[days.length - 1])}</span></span>
    </div>
  );
}

export type BarRow = { key: string; label: string; value: number };

export function BarChart({ rows, format, label }: { rows: BarRow[]; format: (n: number) => string; label: string }) {
  if (!rows.length) return <div className="fn-note fn-empty">Nothing to show</div>;
  const lo = Math.min(0, ...rows.map((r) => r.value)), hi = Math.max(0, ...rows.map((r) => r.value)), span = hi - lo || 1;
  const zero = (-lo / span) * 100;
  return (
    <div className="fn-bars" role="list" aria-label={label}>
      {rows.map((r) => {
        const w = (Math.abs(r.value) / span) * 100;
        const text = `${r.value > 0 ? '+' : ''}${format(r.value)}`;
        return (
          <div key={r.key} className="fn-bars-row" role="listitem" title={`${r.label}: ${text}`}>
            <span className="fn-bars-label">{r.label}</span>
            <span className="fn-bars-track">
              <span className="fn-bars-zero" style={{ left: `${zero}%` }} />
              <span className={cx('fn-bars-bar', r.value < 0 ? 'neg' : 'pos')} style={{ left: `${r.value < 0 ? zero - w : zero}%`, width: `${w}%` }} />
            </span>
            <span className={cx('fn-num', r.value > 0 && 'fn-up', r.value < 0 && 'fn-down')}>{text}</span>
          </div>
        );
      })}
    </div>
  );
}

export type PairRow = { key: string; label: string; values: (number | null)[] };

// Horizontal bars, one row per label with one thin bar per series (such as gross and net per month) from one zero baseline.
export function PairBars({ rows, series, format, label }: { rows: PairRow[]; series: { label: string; color: string }[]; format: (n: number) => string; label: string }) {
  if (!rows.length) return <div className="fn-note fn-empty">Nothing to show</div>;
  const hi = Math.max(0, ...rows.flatMap((r) => r.values.map((v) => v ?? 0))) || 1;
  const text = (v: number | null) => (v === null ? '-' : format(v));
  return (
    <div className="fn-pairs">
      <div className="fn-legend">
        {series.map((s) => <span key={s.label} className="fn-legend-item"><span className="fn-swatch" style={{ background: s.color }} />{s.label}</span>)}
      </div>
      <div className="fn-bars" role="list" aria-label={label}>
        {rows.map((r) => (
          <div key={r.key} className="fn-bars-row" role="listitem" title={`${r.label}: ${series.map((s, i) => `${s.label} ${text(r.values[i])}`).join(', ')}`}>
            <span className="fn-bars-label">{r.label}</span>
            <span className="fn-pairs-track">
              {series.map((s, i) => <span key={s.label} className="fn-pairs-bar" style={{ width: `${(Math.max(0, r.values[i] ?? 0) / hi) * 100}%`, background: s.color }} />)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ShareBars({ label, rows, format, min = 2 }: { label: string; rows: Share[]; format: (n: number) => string; min?: number }) {
  if (rows.length < min) return null;
  return (
    <div className="fn-split">
      <span className="fn-split-label">{label}</span>
      <span className="fn-bar" aria-hidden="true">
        {rows.map((r, i) => <span key={r.key} style={{ flexGrow: r.share, background: chartColor(i) }} />)}
      </span>
      {rows.map((r, i) => (
        <span key={r.key} className="fn-share">
          <span className="fn-swatch" style={{ background: chartColor(i) }} />
          <span className="fn-share-name">{r.label}</span>
          <span className="fn-num">{format(r.valueNok)}</span>
          <span className="fn-num fn-pct">{Math.round(r.share * 100)}%</span>
        </span>
      ))}
    </div>
  );
}

export function Sparkline({ closes, up }: { closes: number[]; up: boolean | null }) {
  if (closes.length < 2) return <span className="fn-spark" aria-hidden="true" />;
  const lo = Math.min(...closes), span = Math.max(...closes) - lo || 1;
  const d = closes.map((c, i) => `${i ? 'L' : 'M'}${((i / (closes.length - 1)) * 100).toFixed(2)},${(95 - ((c - lo) / span) * 90).toFixed(2)}`).join('');
  return (
    <svg className={cx('fn-spark', up === true && 'fn-up', up === false && 'fn-down')} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export type CurvePoint = { label: string; values: (number | null)[] };

// Evenly spaced categories on x (e.g. VIX tenors), one line per value column; null values break nothing, they are skipped.
export function CurveChart({ points, lines, format, label }: { points: CurvePoint[]; lines: { label: string; color: string }[]; format: (n: number) => string; label: string }) {
  const all = points.flatMap((p) => p.values).filter((v): v is number => v !== null);
  if (!all.length) return <div className="fn-note fn-empty">No values yet</div>;
  const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
  const x = (i: number) => (points.length > 1 ? (i / (points.length - 1)) * 100 : 50);
  const y = (v: number) => 95 - ((v - lo) / span) * 90;
  const d = (col: number) => points.flatMap((p, i) => (p.values[col] === null ? [] : [`${x(i).toFixed(2)},${y(p.values[col]!).toFixed(2)}`])).map((xy, i) => `${i ? 'L' : 'M'}${xy}`).join('');
  return (
    <div className="fn-lc">
      <div className="fn-plot">
        <div className="fn-lc-area fn-curve">
          <svg className="fn-line" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={label}>
            <line className="base" x1="0" x2="100" y1="95" y2="95" />
            {lines.map((l, col) => <path key={l.label} className={cx(col > 0 && 'prev')} d={d(col)} style={{ stroke: l.color }} />)}
          </svg>
          {lines.map((l, col) => {
            const at = col === 0 ? points.length - 1 : 0, v = points[at]?.values[col];
            return v == null ? null : <span key={l.label} className={cx('fn-end-label', col > 0 && 'start', y(v) < 30 && 'below')} style={{ top: `${y(v)}%` }}><span className="fn-swatch" style={{ background: l.color }} />{l.label}</span>;
          })}
          {points.map((p, i) => p.values[0] === null ? null : <span key={p.label} className="fn-dot" style={{ left: `${x(i)}%`, top: `${y(p.values[0])}%`, background: lines[0].color }} title={`${p.label}: ${format(p.values[0])}`} />)}
        </div>
        <span className="fn-axis fn-num"><span>{format(hi)}</span><span>{format(lo)}</span></span>
      </div>
    </div>
  );
}

export type HeatTile = { key: string; value: number; symbol: string; pct: string; step: number; title: string };
export type TileLabel = 'full' | 'symbol' | 'none';

const GAP = 2;
const textWidth = (t: string) => t.length * 7 + 8;

// Symbol and day % from 56x36 px, the symbol alone from 32x20 px, nothing below or when the text would not fit whole.
export function tileLabel(w: number, h: number, symbol: string, pct: string): TileLabel {
  if (w >= 56 && h >= 36 && w >= textWidth(symbol) && w >= textWidth(pct)) return 'full';
  if (w >= 32 && h >= 20 && w >= textWidth(symbol)) return 'symbol';
  return 'none';
}

// Lays the tiles out one gap larger than the box and trims a gap off each tile's right and bottom, so tiles sit GAP apart and flush with the box.
export function heatLayout(tiles: HeatTile[], width: number, height: number): (Rect & { tile: HeatTile; label: TileLabel })[] {
  const by = new Map(tiles.map((t) => [t.key, t]));
  return treemap(tiles, width + GAP, height + GAP).map((r) => {
    const tile = by.get(r.key)!;
    const w = Math.max(0, r.w - GAP), h = Math.max(0, r.h - GAP);
    return { key: r.key, x: r.x, y: r.y, w, h, tile, label: tileLabel(w, h, tile.symbol, tile.pct) };
  });
}

const heatVar = (step: number) => (step < 0 ? `var(--heat-loss-${-step})` : step > 0 ? `var(--heat-gain-${step})` : 'var(--heat-0)');

export function Treemap({ tiles, label, onOpen }: { tiles: HeatTile[]; label: string; onOpen: (key: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const height = Math.round(Math.max(260, Math.min(440, width * 0.55)));
  return (
    <div ref={box} className="fn-treemap" style={{ height }} role="group" aria-label={label}>
      {width > 0 && heatLayout(tiles, width, height).map((r) => (
        <button key={r.key} type="button" className="fn-tile" title={r.tile.title} aria-label={r.tile.title} onClick={() => onOpen(r.key)}
          style={{ left: r.x, top: r.y, width: r.w, height: r.h, background: heatVar(r.tile.step) }}>
          {r.label !== 'none' && <span className="fn-tile-sym">{r.tile.symbol}</span>}
          {r.label === 'full' && <span className="fn-tile-pct">{r.tile.pct}</span>}
        </button>
      ))}
    </div>
  );
}

const LEGEND = [{ at: 1, text: '-2%' }, { at: 2, text: '-1%' }, { at: 3.5, text: '0' }, { at: 5, text: '+1%' }, { at: 6, text: '+2%' }];

export function HeatLegend() {
  return (
    <div className="fn-heat-legend" aria-label="Day change colours: -2% to +2%">
      <span className="fn-heat-steps" aria-hidden="true">{[-3, -2, -1, 0, 1, 2, 3].map((s) => <span key={s} style={{ background: heatVar(s) }} />)}</span>
      <span className="fn-heat-ticks fn-num" aria-hidden="true">{LEGEND.map((l) => <span key={l.text} style={{ left: `${(l.at / 7) * 100}%` }}>{l.text}</span>)}</span>
    </div>
  );
}
