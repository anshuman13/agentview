import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';
import type { TsInlayHint } from '../../../../../shared/protocol';

class HintWidget extends WidgetType {
  constructor(readonly hint: TsInlayHint) {
    super();
  }
  eq(other: HintWidget) {
    const a = this.hint;
    const b = other.hint;
    return a.text === b.text && a.kind === b.kind && a.before === b.before && a.after === b.after;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = `cd-inlay cd-inlay-${this.hint.kind}`;
    if (this.hint.before) el.classList.add('cd-inlay-before');
    if (this.hint.after) el.classList.add('cd-inlay-after');
    el.textContent = this.hint.text;
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

const setHints = StateEffect.define<TsInlayHint[]>();

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    for (const e of tr.effects)
      if (e.is(setHints)) {
        const len = tr.state.doc.length;
        return Decoration.set(
          e.value
            .filter((h) => h.pos <= len)
            .map((h) =>
              Decoration.widget({ widget: new HintWidget(h), side: h.kind === 'parameter' ? -1 : 1 }).range(h.pos),
            ),
          true,
        );
      }
    return set.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

// Holding Ctrl+Option shows the hints while the setting is "while holding".
const held = ViewPlugin.fromClass(
  class {
    constructor(readonly view: EditorView) {
      window.addEventListener('keydown', this.key);
      window.addEventListener('keyup', this.key);
      window.addEventListener('blur', this.release);
    }
    key = (e: KeyboardEvent) => this.view.dom.classList.toggle('cd-inlay-held', e.ctrlKey && e.altKey);
    release = () => this.view.dom.classList.remove('cd-inlay-held');
    destroy() {
      window.removeEventListener('keydown', this.key);
      window.removeEventListener('keyup', this.key);
      window.removeEventListener('blur', this.release);
    }
  },
);

// tsserver's inlay hints for the visible lines, asked 300 ms after the text or the scroll position stops changing.
export function inlayHints(
  ask: (view: EditorView, from: number, to: number) => Promise<TsInlayHint[] | null>,
  hold: boolean,
) {
  const plugin = ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | undefined;
      constructor(readonly view: EditorView) {
        this.schedule(0);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged) this.schedule(300);
      }
      schedule(ms: number) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.run(), ms);
      }
      async run() {
        const view = this.view;
        const doc = view.state.doc;
        const { from, to } = view.viewport;
        const hints = await ask(view, from, to);
        if (hints && view.state.doc === doc) view.dispatch({ effects: setHints.of(hints) });
      }
      destroy() {
        clearTimeout(this.timer);
      }
    },
  );
  return [field, plugin, hold ? [held, EditorView.editorAttributes.of({ class: 'cd-inlay-hold' })] : []];
}
