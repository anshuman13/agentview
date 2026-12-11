import type { GraphCommit } from '../../../../shared/protocol';

const DAY = 86_400_000;

export type MinimapDay = {
  start: number;
  count: number;
  // Index of the day's first commit in the loaded list, -1 for a day without commits.
  first: number;
  head: boolean;
  branch: boolean;
  tag: boolean;
};

export const dayStart = (at: number) => {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

// One bucket per calendar day from the newest loaded commit's day to the oldest one's, newest first, days without
// commits included; `dayOf` is each commit's bucket. Rounding absorbs daylight saving days of 23 or 25 hours.
export function minimapDays(commits: GraphCommit[]) {
  if (!commits.length) return { days: [] as MinimapDay[], dayOf: [] as number[] };
  const starts = commits.map((c) => dayStart(c.at));
  const newest = Math.max(...starts);
  const oldest = Math.min(...starts);
  const days: MinimapDay[] = [];
  for (let i = 0; i <= Math.round((newest - oldest) / DAY); i++)
    days.push({
      start: dayStart(newest - i * DAY + DAY / 2),
      count: 0,
      first: -1,
      head: false,
      branch: false,
      tag: false,
    });
  const dayOf = starts.map((s) => Math.round((newest - s) / DAY));
  commits.forEach((c, i) => {
    const d = days[dayOf[i]];
    d.count++;
    if (d.first < 0) d.first = i;
    for (const r of c.refs) {
      if (r.kind === 'head') d.head = true;
      else if (r.kind === 'tag') d.tag = true;
      else d.branch = true;
    }
  });
  return { days, dayOf };
}

// The range of days, inclusive, holding the commits from index `from` up to `to`; null when none are loaded.
export function visibleDays(dayOf: number[], from: number, to: number) {
  const seen = dayOf.slice(Math.max(0, from), Math.max(0, to));
  return seen.length ? { from: Math.min(...seen), to: Math.max(...seen) } : null;
}

// The loaded commit index shown at list row `row`: past Working Changes (`work` rows) and the open details panel.
export function commitAtRow(row: number, work: number, panel: { at: number; size: number } | null) {
  const inPanel = panel && row > panel.at ? Math.min(panel.size, row - panel.at) : 0;
  return row - work - inPanel;
}
