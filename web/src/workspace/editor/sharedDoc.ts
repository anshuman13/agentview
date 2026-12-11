import { Annotation, Transaction, type Extension } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';

// Editable views of the same buffer (one file in both split groups) pass each edit to the others, so they show one
// text; each view keeps its own undo history.
const peers = new Map<string, Set<EditorView>>();
const mirrored = Annotation.define<boolean>();

export function sharedDoc(key: string): Extension {
  return [
    ViewPlugin.define((view) => {
      const set = peers.get(key) ?? new Set();
      set.add(view);
      peers.set(key, set);
      return {
        destroy() {
          set.delete(view);
          if (!set.size) peers.delete(key);
        },
      };
    }),
    EditorView.updateListener.of((u) => {
      if (!u.docChanged || u.transactions.some((t) => t.annotation(mirrored))) return;
      for (const peer of peers.get(key) ?? []) {
        if (peer === u.view) continue;
        const same = peer.state.doc.eq(u.startState.doc);
        peer.dispatch({
          changes: same ? u.changes : { from: 0, to: peer.state.doc.length, insert: u.state.doc },
          annotations: [mirrored.of(true), Transaction.addToHistory.of(false)],
        });
      }
    }),
  ];
}

// A mounted editable view of the buffer, if any.
export const viewOf = (key: string): EditorView | null => peers.get(key)?.values().next().value ?? null;
