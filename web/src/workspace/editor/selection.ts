import { type EditorSelection, StateEffect, StateField, type StateCommand, type Transaction } from '@codemirror/state';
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
