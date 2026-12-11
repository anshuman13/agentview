import { type SelectionRange, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, type Command } from '@codemirror/view';
import { getSearchQuery, openSearchPanel, searchPanelOpen, setSearchQuery } from '@codemirror/search';
import { buildQuery, findScope, remember, setFindScope, stepMatch } from './findQuery';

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

const scopeMark = Decoration.mark({ class: 'cd-find-scope' });
export const findScopeShown = EditorView.decorations.compute([findScope], (state) => {
  const scope = state.field(findScope, false);
  return scope && scope.to > scope.from ? Decoration.set(scopeMark.range(scope.from, scope.to)) : Decoration.none;
});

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
