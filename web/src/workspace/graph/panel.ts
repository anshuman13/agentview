import type { GraphCommit } from '../../../../shared/protocol';

// The details panel under a picked row: `size` rows of the windowed list right after list row `at`.
export type Panel = { at: number; size: number } | null;

// The panel for a picked commit hash or 'work' (Working Changes, list row 0 when `work` is 1); null when the
// picked row is not in the list.
export function panelOf(picked: string | null, work: number, commits: GraphCommit[], size: number): Panel {
  const at = rowOf(picked, work, commits);
  return at < 0 ? null : { at, size };
}

// The window's slots from `from` to `to` (in rows, the panel counted as `size`): list row indexes and the panel as
// one slot. A window edge inside the panel moves out to the panel's edge, so it always renders whole.
export function panelSlots(from: number, to: number, panel: Panel) {
  const inside = (i: number) => !!panel && i > panel.at && i <= panel.at + panel.size;
  const start = panel && inside(from) ? panel.at + 1 : from;
  const end = panel && inside(to - 1) ? panel.at + panel.size + 1 : to;
  const slots: (number | 'panel')[] = [];
  for (let i = start; i < end; i++) {
    if (!panel || !inside(i)) slots.push(panel && i > panel.at ? i - panel.size : i);
    else if (i === panel.at + 1) slots.push('panel');
  }
  return { from: start, to: end, slots };
}

// List row of a picked key (Working Changes is row 0 when `work` is 1), -1 when it is not in the list.
export function rowOf(picked: string | null, work: number, commits: GraphCommit[]) {
  if (picked === 'work') return work ? 0 : -1;
  const i = picked === null ? -1 : commits.findIndex((c) => c.hash === picked);
  return i < 0 ? -1 : work + i;
}

const keyAt = (i: number, work: number, commits: GraphCommit[]) => (i < work ? 'work' : commits[i - work].hash);

// The key `delta` rows from the picked one, held to the loaded rows (Infinity steps to the last); the first row when
// nothing is picked, null when the list is empty.
export function stepKey(picked: string | null, delta: number, work: number, commits: GraphCommit[]) {
  const count = work + commits.length;
  if (!count) return null;
  const at = rowOf(picked, work, commits);
  const to = at < 0 ? 0 : Math.min(count - 1, Math.max(0, at + delta));
  return keyAt(to, work, commits);
}

// Cmd/Ctrl+click: the commit joins or leaves the selection, which starts from the picked commit.
export function toggleSelected(selected: string[], picked: string | null, key: string) {
  const base = selected.length || !picked || picked === 'work' ? selected : [picked];
  return base.includes(key) ? base.filter((k) => k !== key) : [...base, key];
}

// Shift+Up/Down: steps like `stepKey` and adds both rows to the selection (Working Changes is never in it).
export function extendSelected(
  selected: string[],
  picked: string | null,
  delta: number,
  work: number,
  commits: GraphCommit[],
) {
  const to = stepKey(picked, delta, work, commits);
  const keys = [...selected, picked, to].filter((k): k is string => !!k && k !== 'work');
  return { to, selected: [...new Set(keys)] };
}

// The loaded commits reachable from HEAD's row along parents.
export function headHistory(commits: GraphCommit[]) {
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const seen = new Set<string>();
  const todo = commits.filter((c) => c.refs.some((r) => r.kind === 'head')).map((c) => c.hash);
  for (let hash = todo.pop(); hash; hash = todo.pop()) {
    const c = byHash.get(hash);
    if (!c || seen.has(hash)) continue;
    seen.add(hash);
    todo.push(...c.parents);
  }
  return seen;
}

// The search match after (dir 1) or before (dir -1) `from` in Highlight mode, wrapping at either end. `hashes` are the
// matches newest first; when `from` is not one, the nearest match below or above its graph row, a match not yet loaded
// counting as below every row.
export function nextMatch(hashes: string[], rows: { hash: string }[], from: string | null, dir: 1 | -1) {
  if (!hashes.length) return null;
  const at = from ? hashes.indexOf(from) : -1;
  if (at >= 0) return hashes[(at + dir + hashes.length) % hashes.length];
  const index = new Map(rows.map((r, i) => [r.hash, i]));
  const pos = from === null ? -1 : (index.get(from) ?? -1);
  const place = (h: string) => index.get(h) ?? Infinity;
  if (dir === 1) return hashes.find((h) => place(h) > pos) ?? hashes[0];
  return [...hashes].reverse().find((h) => place(h) < pos) ?? hashes[hashes.length - 1];
}
