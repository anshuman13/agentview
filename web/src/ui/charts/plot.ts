import { treemap, type Rect } from '../../../../shared/finance/world';

// Series colours in one order on web and Android (shared/fixtures/chart-colours.json): --chart-1..6, then --fg-muted.
export const chartColor = (i: number) => (i < 6 ? `var(--chart-${i + 1})` : 'var(--fg-muted)');

export type LinePoint = { day: string; value: number };
export type LineSeries = { key: string; label?: string; color: string; points: LinePoint[] };
export type ChartMarker = { day: string; kind: 'buy' | 'sell'; label?: string };

const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const shortDay = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

// On log, equal vertical distances are equal percentage moves; a series with a value at or below zero stays linear.
export function linePlot(series: LineSeries[], baseline?: number, log = false) {
  const pts = series.flatMap((s) => s.points);
  const days = [...new Set(pts.map((p) => p.day))].sort();
  const values = pts.map((p) => p.value).concat(baseline === undefined ? [] : [baseline]);
  const lo = Math.min(...values),
    hi = Math.max(...values);
  const f = log && lo > 0 ? Math.log : (v: number) => v;
  const flo = f(lo),
    span = f(hi) - flo || 1;
  const t0 = days.length ? dayMs(days[0]) : 0,
    tSpan = days.length > 1 ? dayMs(days[days.length - 1]) - t0 : 0;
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
  for (const [k, i] of order.entries()) out[i] = p[k];
  return out;
}

export function valueOn(points: LinePoint[], day: string): number | null {
  let v: number | null = null;
  for (const p of points) {
    if (p.day > day) break;
    v = p.value;
  }
  return v;
}

export function nearestDay(days: string[], frac: number): string | null {
  if (!days.length) return null;
  const t0 = dayMs(days[0]),
    t = t0 + frac * (dayMs(days[days.length - 1]) - t0);
  return days.reduce((best, d) => (Math.abs(dayMs(d) - t) < Math.abs(dayMs(best) - t) ? d : best));
}

export const linePath = (points: LinePoint[], x: (d: string) => number, y: (v: number) => number) => {
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.day).toFixed(2)},${y(p.value).toFixed(2)}`).join('');
  return points.length > 1 ? d : `${d}l0.01,0`;
};

// The line closed down to the baseline, for an area fill under a single series.
export const areaPath = (points: LinePoint[], x: (d: string) => number, y: (v: number) => number, base: number) =>
  points.length < 2
    ? ''
    : `${linePath(points, x, y)}L${x(points[points.length - 1].day).toFixed(2)},${base.toFixed(2)}L${x(points[0].day).toFixed(2)},${base.toFixed(2)}Z`;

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
export function heatLayout(
  tiles: HeatTile[],
  width: number,
  height: number,
): (Rect & { tile: HeatTile; label: TileLabel })[] {
  const by = new Map(tiles.map((t) => [t.key, t]));
  return treemap(tiles, width + GAP, height + GAP).flatMap((r) => {
    const tile = by.get(r.key);
    if (!tile) return [];
    const w = Math.max(0, r.w - GAP),
      h = Math.max(0, r.h - GAP);
    return [{ key: r.key, x: r.x, y: r.y, w, h, tile, label: tileLabel(w, h, tile.symbol, tile.pct) }];
  });
}

export const heatVar = (step: number) =>
  step < 0 ? `var(--heat-loss-${-step})` : step > 0 ? `var(--heat-gain-${step})` : 'var(--heat-0)';
