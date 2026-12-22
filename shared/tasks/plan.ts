export type Span = [number, number];

const EST_RE = /~\s*(?:(\d+)\s*h(?:\s*(\d+)\s*m?)?|(\d+)\s*m(?:ins?)?)\b/i;
const MIN_GAP = 15;

export function estimateMin(title: string | null) {
  const m = title?.match(EST_RE);
  if (!m) return null;
  const n = m[3] != null ? Number(m[3]) : Number(m[1]) * 60 + Number(m[2] ?? 0);
  return n > 0 ? n : null;
}

export const minutesText = (n: number) =>
  n >= 60 ? `${Math.floor(n / 60)}h${n % 60 ? String(n % 60).padStart(2, '0') : ''}` : `${n}m`;

function freeGaps(busy: Span[], from: number, to: number): Span[] {
  const out: Span[] = [];
  let at = from;
  for (const [a, b] of [...busy].sort((x, y) => x[0] - y[0])) {
    if (b <= at) continue;
    if (a > at) out.push([at, Math.min(a, to)]);
    at = Math.max(at, b);
    if (at >= to) break;
  }
  if (at < to) out.push([at, to]);
  return out.filter(([a, b]) => b - a >= MIN_GAP * 60_000);
}

export function workGaps(busy: Span[], now: number, startHour = 8, endHour = 17) {
  const d = new Date(now);
  const open = new Date(d.getFullYear(), d.getMonth(), d.getDate(), startHour).getTime();
  const close = new Date(d.getFullYear(), d.getMonth(), d.getDate(), endHour).getTime();
  return freeGaps(busy, Math.max(now, open), close);
}

const DEFAULT_MIN = 30;
export const taskMin = (title: string | null) => estimateMin(title) ?? DEFAULT_MIN;

function weekGaps(busy: Span[], now: number, startHour: number, endHour: number) {
  const d = new Date(now);
  const days = 5 - d.getDay();
  if (d.getDay() === 0 || days < 0) return null;
  const day = (i: number, h = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h).getTime();
  return {
    days,
    day,
    gaps: Array.from({ length: days + 1 }, (_, i) => workGaps(busy, Math.max(now, day(i)), startHour, endHour)).flat(),
  };
}

export function atRisk<T extends { title: string | null; due: number }>(
  tasks: T[],
  busy: Span[],
  now: number,
  startHour = 8,
  endHour = 17,
): { task: T; short: number }[] {
  const w = weekGaps(busy, now, startHour, endHour);
  if (!w) return [];
  const { days, day, gaps } = w;
  const freeBy = (t: number) => Math.round(gaps.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, t) - a), 0) / 60_000);
  const close = day(0, endHour);
  const due = tasks
    .filter((t) => t.due < day(days + 1))
    .map((task) => ({ task, by: task.due < now ? Math.max(close, now) : task.due }))
    .sort((a, b) => a.by - b.by);
  const out: { task: T; short: number }[] = [];
  let need = 0;
  for (const { task, by } of due) {
    need += taskMin(task.title);
    const short = need - freeBy(by);
    if (short > 0) out.push({ task, short });
  }
  return out;
}
