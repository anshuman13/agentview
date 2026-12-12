import { syntaxTree } from '@codemirror/language';
import { type EditorState, RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  hoverTooltip,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import { type UnicodeFlag, unicodeFlags } from './unicodeFinder';

const PROSE = /(\.(md|mdx|markdown|txt)|(^|\/)[^./]+)$/i;

function where(state: EditorState, pos: number): 'comment' | 'string' | null {
  for (
    let n: ReturnType<typeof syntaxTree>['topNode'] | null = syntaxTree(state).resolveInner(pos, 1);
    n;
    n = n.parent
  ) {
    if (/Comment/.test(n.name)) return 'comment';
    if (/String|Template/.test(n.name)) return 'string';
  }
  return null;
}

function build(view: EditorView, confusables: boolean): DecorationSet {
  const out = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges)
    for (const f of unicodeFlags(view.state.sliceDoc(from, to), from, confusables, (p) => where(view.state, p)))
      out.add(f.from, f.to, Decoration.mark({ class: 'cd-unicode', flag: f }));
  return out.finish();
}

function hint(view: EditorView, f: UnicodeFlag) {
  const dom = document.createElement('div');
  dom.className = 'cd-unicode-hint';
  dom.append(`${f.code} ${f.name}`);
  if (f.replace !== undefined && !view.state.readOnly) {
    const fix = document.createElement('button');
    fix.textContent = f.replace ? `Replace with ${f.replace === ' ' ? 'a space' : `"${f.replace}"`}` : 'Remove';
    fix.onclick = () => view.dispatch({ changes: { from: f.from, to: f.to, insert: f.replace }, userEvent: 'input' });
    dom.append(fix);
  }
  return { dom };
}

// VS Code's editor.unicodeHighlight: a boxed highlight on invisible and ASCII look-alike characters, with a hover
// that names the character and replaces it (unicodeFinder.ts); Markdown and plain text skip the look-alikes.
export function unicodeHighlight(path: string) {
  const confusables = !PROSE.test(path);
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view, confusables);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state))
          this.decorations = build(u.view, confusables);
      }
    },
    { decorations: (v) => v.decorations },
  );
  const hover = hoverTooltip((view, pos) => {
    let flag: UnicodeFlag | null = null;
    view.plugin(plugin)?.decorations.between(pos, pos, (from, to, d) => {
      if (from <= pos && pos <= to) flag = d.spec.flag as UnicodeFlag;
    });
    const f = flag as UnicodeFlag | null;
    return f && { pos: f.from, end: f.to, create: (v) => hint(v, f) };
  });
  return [plugin, hover];
}
