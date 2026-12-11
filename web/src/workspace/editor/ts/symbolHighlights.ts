import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';

type Highlight = { from: number; to: number; write: boolean };

const setHighlights = StateEffect.define<Highlight[]>();
const read = Decoration.mark({ class: 'cd-symbol-read' });
const write = Decoration.mark({ class: 'cd-symbol-write' });

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    for (const e of tr.effects)
      if (e.is(setHighlights)) {
        const len = tr.state.doc.length;
        return Decoration.set(
          e.value.filter((h) => h.to <= len && h.from < h.to).map((h) => (h.write ? write : read).range(h.from, h.to)),
          true,
        );
      }
    return tr.docChanged ? Decoration.none : set.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

// Marks every read and write of the symbol at the caret, asked 250 ms after the caret or text stops moving.
export function symbolHighlights(ask: (view: EditorView, pos: number) => Promise<Highlight[]>) {
  const plugin = ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | undefined;
      constructor(readonly view: EditorView) {}
      update(u: ViewUpdate) {
        if (!u.selectionSet && !u.docChanged) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.run(), 250);
      }
      async run() {
        const view = this.view;
        const { head, empty } = view.state.selection.main;
        const doc = view.state.doc;
        const list = empty && view.state.wordAt(head) ? await ask(view, head) : [];
        if (view.state.doc === doc && view.state.selection.main.head === head)
          view.dispatch({ effects: setHighlights.of(list) });
      }
      destroy() {
        clearTimeout(this.timer);
      }
    },
  );
  return [field, plugin];
}
