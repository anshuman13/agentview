import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { GraphCommit } from '../../../../shared/protocol';
import { commitAtRow, minimapDays, visibleDays, type MinimapDay } from './minimap';
import type { Panel } from './panel';
import { Pressable, cssVars } from '../../ui';

const MARK = 3;

function draw(el: HTMLCanvasElement, days: MinimapDay[]) {
  const g = el.getContext('2d');
  if (!g) return;
  const width = el.clientWidth;
  const height = el.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  el.width = width * dpr;
  el.height = height * dpr;
  g.scale(dpr, dpr);
  const css = getComputedStyle(el);
  const color = (name: string) => css.getPropertyValue(name).trim();
  const step = width / days.length;
  const max = Math.max(...days.map((d) => d.count));
  const room = height - MARK - 2;
  days.forEach((d, i) => {
    const x = i * step;
    const w = Math.max(1, step - (step > 3 ? 1 : 0));
    if (d.count) {
      const h = Math.max(2, Math.round(room * Math.sqrt(d.count / max)));
      g.fillStyle = color('--fg-muted');
      g.fillRect(x, height - h, w, h);
    }
    const mark = d.head ? '--graph-lane-1' : d.tag ? '--graph-lane-8' : d.branch ? '--graph-lane-2' : '';
    if (mark) {
      g.fillStyle = color(mark);
      g.fillRect(x, 0, Math.max(MARK, w), MARK);
    }
  });
}

// The nearest day with commits to day `i`.
function nearest(days: MinimapDay[], i: number) {
  for (let d = 0; d < days.length; d++) {
    if (days[i - d]?.first >= 0) return days[i - d];
    if (days[i + d]?.first >= 0) return days[i + d];
  }
  return null;
}

// The strip above the graph rows: one bar per day of the loaded commits (newest on the left), a mark on top for
// HEAD, tag and branch days, and the days in view highlighted. A click goes to the nearest day's first commit.
function Minimap({
  days,
  view,
  onDay,
}: {
  days: MinimapDay[];
  view: { from: number; to: number } | null;
  onDay: (first: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [tip, setTip] = useState('');
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !days.length) return;
    draw(el, days);
    const size = new ResizeObserver(() => draw(el, days));
    size.observe(el);
    return () => size.disconnect();
  }, [days]);
  if (!days.length) return null;
  const at = (e: MouseEvent<HTMLButtonElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.floor(((e.clientX - box.left) / box.width) * days.length);
    return nearest(days, Math.min(days.length - 1, Math.max(0, i)));
  };
  const pct = (n: number) => `${(n / days.length) * 100}%`;
  return (
    <Pressable
      className="graph-minimap"
      aria-label="Commit minimap"
      title={tip}
      onClick={(e) => {
        const d = at(e);
        if (d) onDay(d.first);
      }}
      onMouseMove={(e) => {
        const d = at(e);
        setTip(d ? `${new Date(d.start).toLocaleDateString()}: ${d.count} commit${d.count === 1 ? '' : 's'}` : '');
      }}
    >
      <canvas ref={ref} aria-hidden />
      {view && (
        <span
          className="graph-minimap-view"
          style={cssVars({ '--from': pct(view.from), '--span': pct(view.to - view.from + 1) })}
        />
      )}
    </Pressable>
  );
}

// The minimap for the graph's loaded commits, its view range read from the scroll box `box` of `row`-high rows.
export function GraphMinimap({
  on,
  searching,
  commits,
  box,
  row,
  work,
  panel,
  onSeek,
}: {
  on: boolean;
  searching: boolean;
  commits: GraphCommit[];
  box: HTMLElement | null;
  row: number;
  work: number;
  panel: Panel;
  onSeek: (hash: string) => void;
}) {
  const { days, dayOf } = useMemo(() => minimapDays(on ? commits : []), [on, commits]);
  const top = box ? Math.floor(box.scrollTop / row) : 0;
  const bottom = box ? Math.ceil((box.scrollTop + box.clientHeight) / row) : 0;
  const view = visibleDays(dayOf, commitAtRow(top, work, panel), commitAtRow(bottom, work, panel));
  if (!on || searching) return null;
  return <Minimap days={days} view={view} onDay={(i) => onSeek(commits[i].hash)} />;
}
