import type { Share } from '../../../shared/finance/finance';
import type { ShareSlice } from '../ui';

export const pct = (n: number | null) =>
  n === null
    ? '-'
    : `${n > 0 ? '+' : ''}${n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;

const HOUR = 3_600_000;
// Markets: the page header shows the newest section time; a section names its own time only when it is more than an
// hour from that one (docs/features/tools.md, Finance).
export const newestAsOf = (times: (number | null)[]) => {
  const known = times.filter((t): t is number => t !== null);
  return known.length ? Math.max(...known) : null;
};
export const ownAsOf = (asOf: number | null, at: number | null) =>
  asOf !== null && at !== null && Math.abs(at - asOf) > HOUR;

export const slices = (rows: Share[]): ShareSlice[] => rows.map((r) => ({ ...r, value: r.valueNok }));

// The gain or loss tone of a signed number for StatTile and KeyValueList; zero and missing stay plain.
export const toneOf = (n: number | null) =>
  n === null || n === 0 ? undefined : n > 0 ? ('gain' as const) : ('loss' as const);
