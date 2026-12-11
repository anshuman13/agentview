import { Facet, Prec, StateEffect, StateField } from '@codemirror/state';
import { type Command, type EditorView, keymap, showTooltip, type Tooltip } from '@codemirror/view';

type Ask = (view: EditorView, pos: number) => Promise<Tooltip | null>;

const hoverSource = Facet.define<Ask, Ask | null>({ combine: (asks) => asks[0] ?? null });
const setHover = StateEffect.define<Tooltip | null>();

const hoverField = StateField.define<Tooltip | null>({
  create: () => null,
  update(tip, tr) {
    for (const e of tr.effects) if (e.is(setHover)) return e.value;
    return tr.docChanged || tr.selection ? null : tip;
  },
  provide: (f) => showTooltip.from(f),
});

// The hover card at the caret (VS Code's Cmd+K Cmd+I); typing, a caret move or Escape closes it.
export const showHover: Command = (view) => {
  const ask = view.state.facet(hoverSource);
  if (!ask) return false;
  const { doc, selection } = view.state;
  void ask(view, selection.main.head).then((tip) => {
    if (tip && view.state.doc === doc && view.state.selection.eq(selection))
      view.dispatch({ effects: setHover.of({ ...tip, above: true }) });
  });
  return true;
};

const closeHover: Command = (view) => {
  if (!view.state.field(hoverField, false)) return false;
  view.dispatch({ effects: setHover.of(null) });
  return true;
};

export const hoverKey = (ask: Ask) => [
  hoverSource.of(ask),
  hoverField,
  Prec.high(keymap.of([{ key: 'Escape', run: closeHover }])),
];
