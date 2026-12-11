import { type SelectionRange, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  type Command,
} from '@codemirror/view';
import { getSearchQuery, openSearchPanel, searchPanelOpen, setSearchQuery } from '@codemirror/search';
import { buildQuery, findScope, hits, remember, setFindScope, stepMatch } from './findQuery';

// Whether the find widget shows its replace row; never in a read-only view.
export const showReplace = StateEffect.define<boolean>();
export const replaceShown = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(showReplace)) value = e.value && !tr.state.readOnly;
    return value;
  },
});

const openWith =
  (replace: boolean): Command =>
  (view) => {
    view.dispatch({ effects: showReplace.of(replace) });
    return openSearchPanel(view);
  };
export const openFind = openWith(false);
export const openReplace = openWith(true);

// The last 20 find and replace queries, stepped with Up and Down in the widget's fields.
export const findHistory = { find: [] as string[], replace: [] as string[] };
export function rememberQuery(view: EditorView) {
  const q = getSearchQuery(view.state);
  findHistory.find = remember(findHistory.find, q.search);
  findHistory.replace = remember(findHistory.replace, q.replace);
}

// Selects the next (dir 1) or previous match; with no query yet it opens the widget (Cmd+G, Shift+Cmd+G, F3).
export function stepFind(view: EditorView, dir: 1 | -1) {
  const query = getSearchQuery(view.state);
  if (!query.search) return searchPanelOpen(view.state) || openFind(view);
  rememberQuery(view);
  const hit = stepMatch(view.state, query, dir);
  if (hit)
    view.dispatch({
      selection: { anchor: hit.from, head: hit.to },
      effects: EditorView.scrollIntoView(hit.from, { y: 'center' }),
      userEvent: 'select.search',
    });
  return true;
}
export const findNextMatch: Command = (view) => stepFind(view, 1);
export const findPreviousMatch: Command = (view) => stepFind(view, -1);

// Cmd+E: the selection, or the word at the caret, becomes the find query without opening the widget.
export const useSelectionForFind: Command = (view) => {
  const { state } = view;
  const main = state.selection.main;
  const word = main.empty ? state.wordAt(main.head) : main;
  if (!word) return true;
  const q = getSearchQuery(state);
  const text = state.sliceDoc(word.from, word.to);
  const search = q.regexp ? text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') : text;
  view.dispatch({ effects: setSearchQuery.of(buildQuery({ ...q, search }).query) });
  rememberQuery(view);
  return true;
};

// Find in Selection (Alt+Cmd+L): on, it keeps the range selected when the widget opened, or the current selection (the caret's line when nothing is selected).
export function toggleFindInSelection(view: EditorView, opened?: SelectionRange) {
  const { state } = view;
  if (state.field(findScope, false)) {
    view.dispatch({ effects: setFindScope.of(null) });
    return true;
  }
  const main = opened && !opened.empty && opened.to <= state.doc.length ? opened : state.selection.main;
  const scope = main.empty ? state.doc.lineAt(main.head) : main;
  view.dispatch({ effects: setFindScope.of({ from: scope.from, to: scope.to }) });
  return true;
}

// Find in Selection's shading and match highlights: CodeMirror's own highlights are hidden while it is on
// (.cd-find-scoped) and only the matches inside the range are drawn.
const scopeMark = Decoration.mark({ class: 'cd-find-scope' });
const hitMark = Decoration.mark({ class: 'cd-find-hit' });
const hitSelected = Decoration.mark({ class: 'cd-find-hit cd-find-hit-selected' });

function hitMarks(view: EditorView) {
  const { state } = view;
  const query = getSearchQuery(state);
  const marks = [];
  for (const { from, to } of view.visibleRanges) {
    for (const hit of hits(state, query, from)) {
      if (hit.from > to) break;
      const selected = state.selection.ranges.some((r) => r.from === hit.from && r.to === hit.to);
      marks.push((selected ? hitSelected : hitMark).range(hit.from, hit.to));
    }
  }
  return marks;
}

function scopeDecorations(view: EditorView): DecorationSet {
  const scope = view.state.field(findScope, false);
  if (!scope || scope.to <= scope.from) return Decoration.none;
  const hitRanges = searchPanelOpen(view.state) ? hitMarks(view) : [];
  return Decoration.set([scopeMark.range(scope.from, scope.to), ...hitRanges], true);
}

export const findScopeShown = [
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = scopeDecorations(view);
      }
      update(u: ViewUpdate) {
        this.decorations = scopeDecorations(u.view);
      }
    },
    { decorations: (p) => p.decorations },
  ),
  EditorView.editorAttributes.compute(
    [findScope],
    (state): Record<string, string> => (state.field(findScope, false) ? { class: 'cd-find-scoped' } : {}),
  ),
];

// Go to Line: the view asking for the quick input; GoToLine.tsx shows it while set.
let goTo: EditorView | null = null;
const subs = new Set<() => void>();
const emit = () => {
  for (const f of subs) f();
};
export const openGoToLine: Command = (view) => {
  goTo = view;
  emit();
  return true;
};
export const goToTarget = () => goTo;
export function closeGoToLine() {
  goTo = null;
  emit();
}
export function onGoToLine(f: () => void) {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}

// Puts the caret on `line`:`col` (1-based, col clamped to the line) with the line centred.
export function goToLine(view: EditorView, line: number, col: number) {
  const l = view.state.doc.line(Math.min(line, view.state.doc.lines));
  const pos = l.from + Math.min(col - 1, l.length);
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
  view.focus();
}
