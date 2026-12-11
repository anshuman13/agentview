import type { EditorState, StateCommand, StateEffect } from '@codemirror/state';
import { ensureSyntaxTree, foldable, foldedRanges, foldEffect, syntaxTree, unfoldEffect } from '@codemirror/language';

type Range = { from: number; to: number };

// The innermost foldable block around pos: from the nearest line at or above it that opens one.
function enclosing(state: EditorState, pos: number): Range | null {
  for (let n = state.doc.lineAt(pos).number; n >= 1; n--) {
    const line = state.doc.line(n);
    const block = foldable(state, line.from, line.to);
    if (block && block.to >= pos) return block;
  }
  return null;
}

// Every foldable block with its nesting level, 1 for the outermost.
export function foldLevels(state: EditorState) {
  ensureSyntaxTree(state, state.doc.length, 200);
  const out: (Range & { level: number })[] = [];
  const open: number[] = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const block = foldable(state, line.from, line.to);
    if (!block) continue;
    while (open.length && open[open.length - 1] < line.from) open.pop();
    out.push({ ...block, level: open.length + 1 });
    open.push(block.to);
  }
  return out;
}

const isFolded = (state: EditorState, r: Range) => {
  let hit = false;
  foldedRanges(state).between(r.from, r.from, (from, to) => {
    hit ||= from === r.from && to === r.to;
  });
  return hit;
};

const run =
  (effects: (state: EditorState) => StateEffect<Range>[]): StateCommand =>
  ({ state, dispatch }) => {
    const list = effects(state);
    if (!list.length) return false;
    dispatch(state.update({ effects: list }));
    return true;
  };

const enclosingBlocks = (state: EditorState) => state.selection.ranges.flatMap((r) => enclosing(state, r.head) ?? []);

// Folds the innermost block around each cursor (VS Code's Alt+Cmd+[; CodeMirror's foldCode only folds a block that
// starts on the caret's line).
export const foldEnclosing = run((state) => enclosingBlocks(state).map((b) => foldEffect.of(b)));

// Folds or unfolds the innermost block around each cursor.
export const toggleFold = run((state) =>
  enclosingBlocks(state).map((b) => (isFolded(state, b) ? unfoldEffect : foldEffect).of(b)),
);

// The block around each cursor and every block inside it.
export const foldRecursively = run((state) => {
  const blocks = enclosingBlocks(state);
  return foldLevels(state)
    .filter((r) => blocks.some((b) => r.from >= b.from && r.to <= b.to))
    .map((r) => foldEffect.of({ from: r.from, to: r.to }));
});

export const unfoldRecursively = run((state) => {
  const blocks = enclosingBlocks(state);
  const effects: StateEffect<Range>[] = [];
  for (const b of blocks)
    foldedRanges(state).between(b.from, b.to, (from, to) => {
      if (from >= b.from && to <= b.to) effects.push(unfoldEffect.of({ from, to }));
    });
  return effects;
});

// Folds every block at that nesting level, except those holding a cursor.
export const foldLevel = (level: number) =>
  run((state) => {
    const heads = state.selection.ranges.map((r) => r.head);
    return foldLevels(state)
      .filter((r) => r.level === level && !heads.some((h) => h >= state.doc.lineAt(r.from).from && h <= r.to))
      .map((r) => foldEffect.of({ from: r.from, to: r.to }));
  });

// Folds each comment that spans lines down to its first line.
export const foldBlockComments = run((state) => {
  const effects: StateEffect<Range>[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (!/Comment/.test(node.name)) return;
      const first = state.doc.lineAt(node.from);
      if (node.to <= first.to) return false;
      const close = /(\*\/|-->)$/.exec(state.sliceDoc(node.to - 3, node.to))?.[0].length ?? 0;
      if (node.to - close > first.to) effects.push(foldEffect.of({ from: first.to, to: node.to - close }));
      return false;
    },
  });
  return effects;
});
