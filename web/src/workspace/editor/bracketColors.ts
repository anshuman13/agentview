import { syntaxTree } from '@codemirror/language';
import { type EditorState, RangeSetBuilder } from '@codemirror/state';
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';

const OPEN = new Set(['(', '[', '{']);
const CLOSE = new Set([')', ']', '}']);
const DEPTHS = 3;

// The nesting depth (0 to 2, cycling) of every bracket token in the syntax tree up to `to`; brackets inside strings
// and comments are not tokens, so they are skipped.
export function bracketDepths(state: EditorState, to = state.doc.length): { from: number; depth: number }[] {
  const out: { from: number; depth: number }[] = [];
  let depth = 0;
  syntaxTree(state).iterate({
    to,
    enter: (node) => {
      if (OPEN.has(node.name)) out.push({ from: node.from, depth: depth++ % DEPTHS });
      else if (CLOSE.has(node.name)) {
        depth = Math.max(0, depth - 1);
        out.push({ from: node.from, depth: depth % DEPTHS });
      }
    },
  });
  return out;
}

const marks = Array.from({ length: DEPTHS }, (_, i) => Decoration.mark({ class: `cd-bracket-${i}` }));

function build(view: EditorView): DecorationSet {
  const out = new RangeSetBuilder<Decoration>();
  const { from, to } = view.viewport;
  for (const b of bracketDepths(view.state, to)) if (b.from >= from) out.add(b.from, b.from + 1, marks[b.depth]);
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
