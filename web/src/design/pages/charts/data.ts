import { chartColor, type LineSeries } from '../../../ui';

// Made-up values for the chart gallery pages.
const days = (n: number) =>
  Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i * 7)).toISOString().slice(0, 10));
const walk = (n: number, start: number, step: (i: number) => number) => {
  let v = start;
  return days(n).map((day, i) => {
    v += step(i);
    return { day, value: v };
  });
};

export const fmt = (n: number) => n.toLocaleString('en-GB', { maximumFractionDigits: 0 });
export const pct = (n: number) => `${n.toFixed(1)}%`;

export const ONE: LineSeries[] = [
  { key: 'a', color: chartColor(0), points: walk(20, 100, (i) => Math.sin(i / 2) * 6 + 2) },
];
export const THREE: LineSeries[] = [
  { key: 'a', label: 'Fund', color: chartColor(0), points: walk(20, 100, (i) => Math.sin(i / 2) * 4 + 1.5) },
  { key: 'b', label: 'Index A', color: chartColor(1), points: walk(20, 100, (i) => Math.cos(i / 3) * 3 + 1) },
  { key: 'c', label: 'Index B', color: chartColor(2), points: walk(20, 100, (i) => Math.sin(i / 4) * 2 + 0.5) },
];
export const FIVE: LineSeries[] = [0, 1, 2, 3, 4].map((k) => ({
  key: `s${k}`,
  label: `Series ${k + 1}`,
  color: chartColor(k),
  points: walk(12, 100 + k * 5, (i) => Math.sin(i / 2 + k) * 3),
}));
