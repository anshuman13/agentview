import { completionStatus } from '@codemirror/autocomplete';
import { type EditorState, Prec, StateEffect, StateField, type Transaction } from '@codemirror/state';
import { type Command, type EditorView, keymap, showTooltip, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { TsSignature } from '../../../../../shared/protocol';

type Ask = (view: EditorView, pos: number) => Promise<TsSignature | null>;

const setSignature = StateEffect.define<TsSignature | null>();

const signatureField = StateField.define<TsSignature | null>({
  create: () => null,
  update(sig, tr) {
    for (const e of tr.effects) if (e.is(setSignature)) sig = e.value;
    return sig;
  },
  provide: (f) =>
    showTooltip.compute([f, 'selection'], (state) => {
      const sig = state.field(f);
      return (
        sig && {
          pos: state.selection.main.head,
          above: true,
          create: () => ({ dom: card(sig) }),
        }
      );
    }),
});

// The signature with the active parameter in bold, then that parameter's docs and the signature's docs.
function card(sig: TsSignature) {
  const dom = document.createElement('div');
  dom.className = 'cd-ts-hover cd-ts-signature';
  const code = dom.appendChild(document.createElement('pre'));
  code.append(sig.text.slice(0, sig.from));
  code.appendChild(document.createElement('b')).textContent = sig.text.slice(sig.from, sig.to);
  code.append(sig.text.slice(sig.to));
  for (const docs of [sig.param, sig.docs]) if (docs) dom.appendChild(document.createElement('p')).textContent = docs;
  return dom;
}

const typedOpenOrComma = (tr: Transaction) => {
  if (!tr.isUserEvent('input.type')) return false;
  let hit = false;
  tr.changes.iterChanges((_a, _b, _c, _d, text) => {
    hit ||= /[(,]/.test(text.toString());
  });
  return hit;
};

const isOpen = (state: EditorState) => state.field(signatureField, false) != null;

// Typing '(' or ',' asks for the call's signature; while it shows, every edit or caret move asks again, and it
// closes when tsserver finds no call at the caret.
export function signatureHelp(ask: Ask) {
  let seq = 0;
  const refresh = (view: EditorView) => {
    const mine = ++seq;
    const doc = view.state.doc;
    void ask(view, view.state.selection.main.head).then((sig) => {
      if (mine === seq && view.state.doc === doc) view.dispatch({ effects: setSignature.of(sig) });
    });
  };
  const close = (view: EditorView) => {
    if (!isOpen(view.state) || completionStatus(view.state) === 'active') return false;
    seq++;
    view.dispatch({ effects: setSignature.of(null) });
    return true;
  };
  const trigger: Command = (view) => {
    refresh(view);
    return true;
  };
  const watch = ViewPlugin.define((view) => ({
    update(u: ViewUpdate) {
      if (!u.docChanged && !u.selectionSet) return;
      if (u.transactions.some(typedOpenOrComma) || isOpen(u.state)) queueMicrotask(() => refresh(view));
    },
  }));
  return {
    command: trigger,
    extension: [signatureField, watch, Prec.highest(keymap.of([{ key: 'Escape', run: close }]))],
  };
}
