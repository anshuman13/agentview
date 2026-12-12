import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { TsSemanticTokens } from '../../../../../shared/protocol';

const MODIFIERS = new Set(['readonly', 'declaration', 'defaultLibrary']);

export type SemanticMark = { from: number; to: number; cls: string };

// The server's offset, length, type and modifier quadruples as ranges with cm-sem-<type> and modifier classes, sorted
// and cut to the document length.
export function decodeSemantic(tokens: TsSemanticTokens, length: number): SemanticMark[] {
  const { types, modifiers, data } = tokens;
  const marks: SemanticMark[] = [];
  for (let i = 0; i + 3 < data.length; i += 4) {
    const from = data[i];
    const to = Math.min(from + data[i + 1], length);
    const type = types[data[i + 2]];
    if (!type || from >= to) continue;
    const cls = [`cm-sem-${type}`];
    modifiers.forEach((m, b) => {
      if (data[i + 3] & (1 << b) && MODIFIERS.has(m)) cls.push(`cm-sem-${m}`);
    });
    marks.push({ from, to, cls: cls.join(' ') });
  }
  return marks.sort((a, b) => a.from - b.from);
}

const setMarks = StateEffect.define<SemanticMark[]>();

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    for (const e of tr.effects)
      if (e.is(setMarks))
        return Decoration.set(
          e.value.map((m) => Decoration.mark({ class: m.cls }).range(m.from, m.to)),
          true,
        );
    return set.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

// The language server's semantic tokens for the visible lines, asked 300 ms after the text or the scroll position
// stops changing.
export function semanticTokens(ask: (view: EditorView, from: number, to: number) => Promise<TsSemanticTokens | null>) {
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
        const tokens = await ask(view, from, to);
        if (tokens && view.state.doc === doc)
          view.dispatch({ effects: setMarks.of(decodeSemantic(tokens, doc.length)) });
      }
      destroy() {
        clearTimeout(this.timer);
      }
    },
  );
  return [field, plugin];
}
