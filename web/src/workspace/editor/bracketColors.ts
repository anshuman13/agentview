import { syntaxTree } from '@codemirror/language';
import { type EditorState, RangeSetBuilder } from '@codemirror/state';
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { Tree } from '@lezer/common';

const OPEN = new Set(['(', '[', '{']);
const CLOSE = new Set([')', ']', '}']);
const DEPTHS = 3;
const STEP = 256;

// Per syntax tree, the nesting depth before a bracket every STEP brackets, so a scroll resumes from the nearest one.
const checkpoints = new WeakMap<Tree, { pos: number; depth: number }[]>();

// The nesting depth (0 to 2, cycling) of every bracket token in the syntax tree from `from` up to `to`; brackets
// inside strings and comments are not tokens, so they are skipped.
export function bracketDepths(state: EditorState, from = 0, to = state.doc.length): { from: number; depth: number }[] {
  const tree = syntaxTree(state);
  const points = checkpoints.get(tree) ?? [{ pos: 0, depth: 0 }];
  checkpoints.set(tree, points);
  let i = points.length - 1;
  while (points[i].pos > from) i--;
  const start = points[i].pos;
  let depth = points[i].depth;
  let count = 0;
  const out: { from: number; depth: number }[] = [];
  tree.iterate({
    from: start,
    to,
    enter: (node) => {
      if (node.from < start || !(OPEN.has(node.name) || CLOSE.has(node.name))) return;
      if (++count % STEP === 0 && node.from > points[points.length - 1].pos) points.push({ pos: node.from, depth });
      if (CLOSE.has(node.name)) depth = Math.max(0, depth - 1);
      const at = OPEN.has(node.name) ? depth++ : depth;
      if (node.from >= from) out.push({ from: node.from, depth: at % DEPTHS });
    },
  });
  return out;
}

const marks = Array.from({ length: DEPTHS }, (_, i) => Decoration.mark({ class: `cd-bracket-${i}` }));

function build(view: EditorView): DecorationSet {
  const out = new RangeSetBuilder<Decoration>();
  const { from, to } = view.viewport;
  for (const b of bracketDepths(view.state, from, to)) out.add(b.from, b.from + 1, marks[b.depth]);
  return out.finish();
}

// VS Code's Bracket Pair Colorization: (), [] and {} coloured by nesting depth (code.css .cd-bracket-N).
export const bracketColors = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state))
        this.decorations = build(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);
