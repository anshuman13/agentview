import { syntaxTree } from '@codemirror/language';
import { type EditorState, Prec, RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  hoverTooltip,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import { setUi } from '../../../app/store';
import { toast } from '../../../ui';
import { isTsFile } from '../ts/tsApi';
import { findPath, findUrls, type Found, resolvePath } from './linkFinder';

const COMMENT = /Comment/;
const STRING = /String/;

// The comment and string nodes from `from` to `to`, or the whole range when the file has no syntax tree.
export function textNodes(
  state: EditorState,
  from: number,
  to: number,
): { from: number; to: number; string: boolean }[] {
  const tree = syntaxTree(state);
  if (!tree.length) return [{ from, to, string: false }];
  const out: { from: number; to: number; string: boolean }[] = [];
  tree.iterate({
    from,
    to,
    enter: (n) => {
      const string = STRING.test(n.name);
      if (!string && !COMMENT.test(n.name)) return;
      out.push({ from: n.from, to: n.to, string });
      return false;
    },
  });
  return out;
}

type Link = Found & { url: boolean };

function linksIn(state: EditorState, from: number, to: number): Link[] {
  const out: Link[] = [];
  for (const n of textNodes(state, from, to)) {
    const text = state.sliceDoc(n.from, n.to);
    const urls = findUrls(text, n.from);
    out.push(...urls.map((u) => ({ ...u, url: true })));
    const path = n.string && !urls.length ? findPath(text, n.from) : null;
    if (path) out.push({ ...path, url: false });
  }
  return out;
}

const build = (view: EditorView) => {
  const out = new RangeSetBuilder<Decoration>();
  for (const l of linksIn(view.state, view.viewport.from, view.viewport.to))
    out.add(l.from, l.to, Decoration.mark({ class: 'cd-link', link: l }));
  return out.finish();
};

const plugin = ViewPlugin.fromClass(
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

function linkAt(view: EditorView, pos: number): Link | null {
  let found: Link | null = null;
  view.plugin(plugin)?.decorations.between(pos, pos, (from, to, d) => {
    if (from <= pos && pos <= to) found = d.spec.link as Link;
  });
  return found;
}

const followHint = hoverTooltip((view, pos) => {
  const link = linkAt(view, pos);
  if (!link) return null;
  return {
    pos: link.from,
    end: link.to,
    create: () => {
      const dom = document.createElement('div');
      dom.className = 'cd-link-hint';
      dom.textContent = 'Follow link (⌘ + click)';
      return { dom };
    },
  };
});

// Opens the link; false when go to definition should take the click.
function follow(path: string, link: Link): boolean {
  if (link.url) {
    window.open(link.target, '_blank', 'noreferrer');
    return true;
  }
  const name = link.target.split('/').pop() ?? '';
  if (isTsFile(path) && (isTsFile(name) || !name.includes('.'))) return false;
  const file = resolvePath(path, link.target);
  if (!file) toast(`${link.target} is outside the project`);
  else setUi({ openFile: file, follow: false });
  return true;
}

// URLs in comments and strings open in the browser on Cmd+click, and relative path strings open the file in the
// editor; a TypeScript import without a file extension is left to tsserver's go to definition.
export const links = (path: string) => [
  plugin,
  followHint,
  Prec.high(
    EditorView.domEventHandlers({
      mousedown(e, view) {
        if (!(e.metaKey || e.ctrlKey) || e.button !== 0) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        const link = pos == null ? null : linkAt(view, pos);
        if (!link || !follow(path, link)) return false;
        e.preventDefault();
        return true;
      },
    }),
  ),
];
