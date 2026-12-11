import { EditorSelection, type EditorState, type SelectionRange, type StateCommand } from '@codemirror/state';

// The line blocks the selections cover, merged where they touch; a selection ending at a line's start leaves that
// line out. One empty cursor means the whole document, as in VS Code.
function lineBlocks(state: EditorState): { from: number; to: number }[] {
  const { doc, selection } = state;
  if (selection.ranges.length === 1 && selection.main.empty) return [{ from: 1, to: doc.lines }];
  const blocks: { from: number; to: number }[] = [];
  const sorted = [...selection.ranges].sort((a, b) => a.from - b.from);
  for (const r of sorted) {
    const from = doc.lineAt(r.from).number;
    const end = doc.lineAt(r.to);
    const to = Math.max(from, !r.empty && end.from === r.to ? end.number - 1 : end.number);
    const last = blocks.at(-1);
    if (last && from <= last.to + 1) last.to = Math.max(last.to, to);
    else blocks.push({ from, to });
  }
  return blocks;
}

// Rewrites each block's lines; every cursor keeps its line and column, clamped to what is left of the block.
const rewriteLines =
  (rewrite: (lines: string[]) => string[], userEvent: string): StateCommand =>
  ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const { doc } = state;
    const edits: { from: number; to: number; next: string[] }[] = [];
    for (const { from, to } of lineBlocks(state)) {
      const lines = [];
      for (let n = from; n <= to; n++) lines.push(doc.line(n).text);
      const next = rewrite(lines);
      if (next.join('\n') !== lines.join('\n')) edits.push({ from, to, next });
    }
    if (!edits.length) return false;
    const changes = state.changes(
      edits.map((e) => ({ from: doc.line(e.from).from, to: doc.line(e.to).to, insert: e.next.join(state.lineBreak) })),
    );
    const place = (pos: number) => {
      const line = doc.lineAt(pos);
      const edit = edits.find((e) => line.number >= e.from && line.number <= e.to);
      if (!edit) return changes.mapPos(pos);
      const i = Math.min(line.number - edit.from, edit.next.length - 1);
      let at = changes.mapPos(doc.line(edit.from).from, -1);
      for (let k = 0; k < i; k++) at += edit.next[k].length + state.lineBreak.length;
      return at + Math.min(pos - line.from, edit.next[i]?.length ?? 0);
    };
    const selection = EditorSelection.create(
      state.selection.ranges.map((r) => EditorSelection.range(place(r.anchor), place(r.head))),
      state.selection.mainIndex,
    );
    dispatch(state.update({ changes, selection, userEvent }));
    return true;
  };

const collator = new Intl.Collator(undefined, { numeric: true });
export const sortLinesAscending = rewriteLines((l) => [...l].sort(collator.compare), 'input.sort');
export const sortLinesDescending = rewriteLines((l) => [...l].sort((a, b) => collator.compare(b, a)), 'input.sort');
export const deleteDuplicateLines = rewriteLines((l) => [...new Set(l)], 'delete.dedupe');

// VS Code's Join Lines: each selection's lines (or a cursor's line and the next) become one, the break and the next
// line's indent replaced by a single space.
export const joinLines: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const { doc } = state;
  const joins = new Map<number, { from: number; to: number; insert: string }>();
  for (const r of state.selection.ranges) {
    const first = doc.lineAt(r.from).number;
    const last = Math.max(doc.lineAt(r.to).number, first + 1);
    for (let n = first; n < Math.min(last, doc.lines); n++) {
      const line = doc.line(n);
      const next = doc.line(n + 1);
      const lead = /^[ \t]*/.exec(next.text)?.[0].length ?? 0;
      const trail = /[ \t]*$/.exec(line.text)?.[0].length ?? 0;
      const space = line.length - trail === 0 || next.length === lead ? '' : ' ';
      joins.set(n, { from: line.to - trail, to: next.from + lead, insert: space });
    }
  }
  if (!joins.size) return false;
  const changes = state.changes([...joins.values()]);
  const ranges = state.selection.ranges.map((r) => (r.empty ? EditorSelection.cursor(doc.lineAt(r.head).to) : r));
  const selection = EditorSelection.create(
    ranges.map((r) =>
      r.empty
        ? EditorSelection.cursor(changes.mapPos(r.head, -1))
        : EditorSelection.range(changes.mapPos(r.anchor, 1), changes.mapPos(r.head, 1)),
    ),
    state.selection.mainIndex,
  );
  dispatch(state.update({ changes, selection, scrollIntoView: true, userEvent: 'input.join' }));
  return true;
};

// Upper, lower or title case of every selection; an empty cursor takes the word around it.
const transformCase =
  (fn: (text: string) => string): StateCommand =>
  ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const targets = new Map<number, { from: number; to: number }>();
    for (const r of state.selection.ranges) {
      const t = r.empty ? (state.wordAt(r.head) ?? r) : r;
      targets.set(t.from, t);
    }
    const changes = [...targets.values()].flatMap((r) => {
      const text = state.sliceDoc(r.from, r.to);
      const insert = fn(text);
      return insert === text ? [] : [{ from: r.from, to: r.to, insert }];
    });
    if (!changes.length) return false;
    const sameLength = changes.every((c) => c.insert.length === c.to - c.from);
    dispatch(state.update({ changes, selection: sameLength ? state.selection : undefined, userEvent: 'input.case' }));
    return true;
  };

export const toUpperCase = transformCase((t) => t.toLocaleUpperCase());
export const toLowerCase = transformCase((t) => t.toLocaleLowerCase());
export const toTitleCase = transformCase((t) =>
  t
    .toLocaleLowerCase()
    .replace(/(^|[^\p{L}\p{N}'])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toLocaleUpperCase()),
);

// VS Code's Duplicate Selection: a copy of each selection goes right after it and becomes the selection; a cursor
// duplicates its line.
export const duplicateSelection: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const lines = new Set<number>();
  const changes = state.selection.ranges.flatMap((r) => {
    if (!r.empty) return [{ from: r.to, insert: state.sliceDoc(r.from, r.to) }];
    const line = state.doc.lineAt(r.head);
    if (lines.has(line.number)) return [];
    lines.add(line.number);
    return [{ from: line.to, insert: state.lineBreak + line.text }];
  });
  const set = state.changes(changes);
  const selection = EditorSelection.create(
    state.selection.ranges.map((r: SelectionRange) => {
      if (r.empty) {
        const line = state.doc.lineAt(r.head);
        return EditorSelection.cursor(set.mapPos(line.to, 1) - (line.to - r.head));
      }
      const to = set.mapPos(r.to, 1);
      return EditorSelection.range(to - (r.to - r.from), to);
    }),
    state.selection.mainIndex,
  );
  dispatch(state.update({ changes: set, selection, scrollIntoView: true, userEvent: 'input.copyline' }));
  return true;
};
