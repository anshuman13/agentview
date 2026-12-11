// Lane layout of the commit graph. Each lane holds the hash it waits for; a commit takes the first lane that waits for
// it (or a free one) and the other lanes that waited for it end in its dot. Its first parent keeps its lane, other
// parents join a lane that already waits for them or open one.
// The state carries over between pages, so a next page lays out as if it came with the first.

export type LaneState = { lanes: (string | null)[] };
// A line in the row's top half (from lane `from` at the top edge to lane `to` at the middle) or bottom half
// (from `from` at the middle to `to` at the bottom edge). `tone` is the lane whose colour it takes.
export type LaneLine = { half: 'top' | 'bottom'; from: number; to: number; tone: number };
export type LaneRow = { lane: number; width: number; lines: LaneLine[] };

export const emptyLanes = (): LaneState => ({ lanes: [] });

function slot(lanes: (string | null)[], hash: string) {
  const free = lanes.indexOf(null);
  if (free >= 0) {
    lanes[free] = hash;
    return free;
  }
  lanes.push(hash);
  return lanes.length - 1;
}

export function layout(prev: LaneState, commits: { hash: string; parents: string[] }[]) {
  const lanes = [...prev.lanes];
  const rows: LaneRow[] = commits.map((c) => {
    const above = [...lanes];
    let lane = above.indexOf(c.hash);
    if (lane < 0) lane = slot(lanes, c.hash);
    const lines: LaneLine[] = [];
    above.forEach((h, i) => {
      if (h === null) return;
      if (h === c.hash) {
        lines.push({ half: 'top', from: i, to: lane, tone: i });
        if (i !== lane) lanes[i] = null;
      } else lines.push({ half: 'top', from: i, to: i, tone: i }, { half: 'bottom', from: i, to: i, tone: i });
    });
    lanes[lane] = null;
    c.parents.forEach((p, n) => {
      const known = n === 0 ? lane : lanes.indexOf(p);
      const to = known >= 0 ? known : slot(lanes, p);
      lanes[to] = p;
      lines.push({ half: 'bottom', from: lane, to, tone: to });
    });
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    const width = Math.max(above.length, lanes.length, lane + 1);
    return { lane, width, lines };
  });
  return { rows, state: { lanes } };
}
