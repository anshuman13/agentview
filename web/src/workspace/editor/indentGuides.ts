import { RangeSetBuilder, type EditorState } from '@codemirror/state';
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { getIndentUnit } from '@codemirror/language';

const LOOK = 100;

const width = (text: string, tab: number) => {
  let col = 0;
  for (const ch of text) {
    if (ch === ' ') col++;
    else if (ch === '\t') col += tab - (col % tab);
    else return col;
  }
  return -1;
};

// The indent columns of a line; a blank line takes the smaller of its nearest non-blank neighbours, as VS Code does.
export function indentColumns(state: EditorState, n: number): number {
  const doc = state.doc;
  const own = width(doc.line(n).text, state.tabSize);
  if (own >= 0) return own;
  const near = (step: number) => {
    for (let i = n + step, k = 0; i >= 1 && i <= doc.lines && k < LOOK; i += step, k++) {
      const w = width(doc.line(i).text, state.tabSize);
      if (w >= 0) return w;
    }
    return 0;
  };
  return Math.min(near(-1), near(1));
}

function build(view: EditorView): DecorationSet {
  const out = new RangeSetBuilder<Decoration>();
  const { state } = view;
  const unit = getIndentUnit(state) || state.tabSize;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = state.doc.lineAt(pos);
      const levels = Math.floor(indentColumns(state, line.number) / unit);
      if (levels > 0)
        out.add(
          line.from,
          line.from,
          Decoration.line({ class: 'cd-guides', attributes: { style: `--guides: ${levels}; --unit: ${unit}` } }),
        );
      pos = line.to + 1;
    }
  }
  return out.finish();
}

// Thin lines at each indent level, drawn as a line background (code.css .cd-guides).
export const indentGuides = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = build(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);
