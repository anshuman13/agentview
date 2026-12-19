import { cssVars } from '../Layout';
import { OneLine } from '../OneLine';
import { Swatch } from './parts';
import { chartColor } from './plot';

export type ShareSlice = { key: string; label: string; value: number; share: number };

// Shares of a whole as one split bar and a row per share (swatch, name, value, percent); replaces a donut.
export function ShareBar({
  label,
  rows,
  format,
  min = 2,
}: {
  label: string;
  rows: ShareSlice[];
  format: (n: number) => string;
  min?: number;
}) {
  if (rows.length < min) return null;
  return (
    <div className="chart-share">
      <span className="chart-share-label">{label}</span>
      <span className="chart-share-bar" aria-hidden="true">
        {rows.map((r, i) => (
          <span key={r.key} style={cssVars({ '--ch-grow': r.share, '--ch-c': chartColor(i) })} />
        ))}
      </span>
      {rows.map((r, i) => (
        <span key={r.key} className="chart-share-row">
          <Swatch color={chartColor(i)} />
          <OneLine className="chart-share-name">{r.label}</OneLine>
          <span className="chart-num">{format(r.value)}</span>
          <span className="chart-num chart-pct">{Math.round(r.share * 100)}%</span>
        </span>
      ))}
    </div>
  );
}
