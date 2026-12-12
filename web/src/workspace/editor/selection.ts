import {
  EditorSelection,
  type EditorState,
  type SelectionRange,
  StateEffect,
  StateField,
  type StateCommand,
  type Transaction,
} from '@codemirror/state';
import { selectParentSyntax } from '@codemirror/commands';

const push = StateEffect.define<EditorSelection>();
const pop = StateEffect.define<null>();

// The selections Expand Selection grew from, so Shrink Selection can step back; any other selection change drops them.
export const expandHistory = StateField.define<readonly EditorSelection[]>({
  create: () => [],
  update(stack, tr) {
    for (const e of tr.effects) {
      if (e.is(push)) return [...stack, e.value];
      if (e.is(pop)) return stack.slice(0, -1);
    }
    return tr.selection ? [] : stack;
  },
});

// VS Code's Expand Selection (Ctrl+Shift+Cmd+Right): the next syntax node around each selection.
export const expandSelection: StateCommand = ({ state, dispatch }) => {
  let next: Transaction | null = null;
  selectParentSyntax({
    state,
    dispatch: (tr) => {
      next = tr;
    },
  });
  const selection = (next as Transaction | null)?.selection;
  if (!selection || selection.eq(state.selection)) return false;
  dispatch(state.update({ selection, effects: push.of(state.selection), scrollIntoView: true, userEvent: 'select' }));
  return true;
};

// Shrink Selection (Ctrl+Shift+Cmd+Left): back to the selection the last Expand Selection started from.
export const shrinkSelection: StateCommand = ({ state, dispatch }) => {
  const stack = state.field(expandHistory, false) ?? [];
  const last = stack[stack.length - 1];
  if (!last) return false;
  dispatch(state.update({ selection: last, effects: pop.of(null), scrollIntoView: true, userEvent: 'select' }));
  return true;
};

// The word at an empty cursor, or the main selection's text.
function mainText(state: EditorState) {
  const main = state.selection.main;
  if (!main.empty) return { from: main.from, to: main.to };
  const word = state.wordAt(main.head);
  return word ? { from: word.from, to: word.to } : null;
}

// Change All Occurrences (⌘F2): a selection on every occurrence of the main selection or the word at the caret.
export const changeAllOccurrences: StateCommand = ({ state, dispatch }) => {
  const range = mainText(state);
  if (!range) return false;
  const text = state.sliceDoc(range.from, range.to);
  const doc = state.doc.toString();
  const ranges: SelectionRange[] = [];
  for (let at = doc.indexOf(text); at >= 0; at = doc.indexOf(text, at + text.length))
    ranges.push(EditorSelection.range(at, at + text.length));
  const main = ranges.findIndex((r) => r.from === range.from);
  dispatch(state.update({ selection: EditorSelection.create(ranges, Math.max(main, 0)), userEvent: 'select' }));
  return true;
};

// Add Cursors to Line Ends (⇧⌥I): a cursor at the end of every line each selection touches.
export const addCursorsToLineEnds: StateCommand = ({ state, dispatch }) => {
  const ends = new Set<number>();
  for (const r of state.selection.ranges) {
    const last = state.doc.lineAt(r.to).number;
    for (let n = state.doc.lineAt(r.from).number; n <= last; n++) ends.add(state.doc.line(n).to);
  }
  const ranges = [...ends].sort((a, b) => a - b).map((at) => EditorSelection.cursor(at));
  dispatch(state.update({ selection: EditorSelection.create(ranges, ranges.length - 1), userEvent: 'select' }));
  return true;
};

// Move Last Selection to Next Find Match (⌘K ⌘D): the last selection jumps to the next occurrence of its text that is
// not selected yet, wrapping at the end.
export const moveSelectionToNextMatch: StateCommand = ({ state, dispatch }) => {
  // The last selection is the one furthest down: ⌘D adds each match after it and keeps the main selection.
  const { ranges: all } = state.selection;
  const last = all.length - 1;
  const range = all.length > 1 ? { from: all[last].from, to: all[last].to } : mainText(state);
  if (!range) return false;
  const text = state.sliceDoc(range.from, range.to);
  const doc = state.doc.toString();
  const taken = (at: number) => state.selection.ranges.some((r) => r.from === at && r.to === at + text.length);
  let at = doc.indexOf(text, range.to);
  while (at >= 0 && taken(at)) at = doc.indexOf(text, at + text.length);
  if (at < 0) for (at = doc.indexOf(text); at >= 0 && taken(at); ) at = doc.indexOf(text, at + text.length);
  if (at < 0 || at === range.from) return false;
  const ranges = all.filter((_, i) => i !== last);
  ranges.push(EditorSelection.range(at, at + text.length));
  dispatch(
    state.update({
      selection: EditorSelection.create(ranges, ranges.length - 1),
      scrollIntoView: true,
      userEvent: 'select',
    }),
  );
  return true;
};
