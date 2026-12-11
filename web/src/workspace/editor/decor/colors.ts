import { syntaxTree } from '@codemirror/language';
import { RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { findColors, formatColor, parseColor, toHex } from './colorFinder';
import { textNodes } from './links';

const STYLE_FILE = /\.(css|scss|sass|less)$/;
export const hasColors = (path: string) => STYLE_FILE.test(path) || /\.[cm]?[jt]sx?$/.test(path);

// Writes the picked color over the value the swatch sits before, in its notation, as one undo step.
function pick(view: EditorView, dom: HTMLElement, value: string, picked: string) {
  const from = view.posAtDOM(dom);
  if (view.state.sliceDoc(from, from + value.length) !== value) return;
  view.dispatch({
    changes: { from, to: from + value.length, insert: formatColor(value, picked) },
    userEvent: 'input.color',
  });
}

class Swatch extends WidgetType {
  constructor(readonly value: string) {
    super();
  }
  eq(other: Swatch) {
    return other.value === this.value;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement('label');
    dom.className = 'cd-swatch';
    dom.title = 'Pick a color';
    dom.style.setProperty('--swatch', this.value);
    const input = dom.appendChild(document.createElement('input'));
    input.type = 'color';
    const rgba = parseColor(this.value);
    if (rgba) input.value = toHex(rgba);
    input.disabled = view.state.readOnly;
    input.addEventListener('change', () => pick(view, dom, this.value, input.value));
    return dom;
  }
}

function build(view: EditorView, style: boolean): DecorationSet {
  const out = new RangeSetBuilder<Decoration>();
  const { from, to } = view.viewport;
  const regions = style
    ? [{ from, to }]
    : textNodes(view.state, from, to).filter((n) => n.string && syntaxTree(view.state).length);
  for (const r of regions)
    for (const c of findColors(view.state.sliceDoc(r.from, r.to), r.from)) {
      if (style && /Comment/.test(syntaxTree(view.state).resolveInner(c.from, 1).name)) continue;
      out.add(c.from, c.from, Decoration.widget({ widget: new Swatch(c.value), side: -1 }));
    }
  return out.finish();
}

// VS Code's color decorators: a swatch before each color value in style files and TS/JS strings; clicking it opens
// the native color picker.
export const colorSwatches = (path: string) => {
  const style = STYLE_FILE.test(path);
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view, style);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state))
          this.decorations = build(u.view, style);
      }
    },
    { decorations: (v) => v.decorations },
  );
};
