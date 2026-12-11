import { StateEffect, StateField } from '@codemirror/state';
import { EditorView, type Command } from '@codemirror/view';
import { openSearchPanel } from '@codemirror/search';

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
