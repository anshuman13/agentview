import { syntaxTree } from '@codemirror/language';
import { EditorState, StateEffect, StateField } from '@codemirror/state';
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';

export type Range = { from: number; to: number };

// The opening and closing tag names of the HTML (or XML) element whose tag name is at pos, from the syntax tree.
export function tagPair(state: EditorState, pos: number): Range[] {
  const tree = syntaxTree(state);
  for (const side of [-1, 1] as const) {
    const name = tree.resolveInner(pos, side);
    if (name.name !== 'TagName') continue;
    const tag = name.parent;
    const el = tag?.parent;
    if (!tag || el?.name !== 'Element' || (tag.name !== 'OpenTag' && tag.name !== 'CloseTag')) return [];
    const other = el.getChild(tag.name === 'OpenTag' ? 'CloseTag' : 'OpenTag')?.getChild('TagName');
    if (!other || state.sliceDoc(other.from, other.to) !== state.sliceDoc(name.from, name.to)) return [];
    return [
      { from: name.from, to: name.to },
      { from: other.from, to: other.to },
    ].sort((a, b) => a.from - b.from);
  }
  return [];
}

export const setLinked = StateEffect.define<Range[]>();

const inside = (ranges: Range[], pos: number) => ranges.some((r) => r.from <= pos && pos <= r.to);

// The linked tag names around the caret: they grow with text typed at either end and clear once their texts differ
// or the caret leaves them.
export const linkedField = StateField.define<Range[]>({
  create: () => [],
  update(ranges, tr) {
    for (const e of tr.effects) if (e.is(setLinked)) return e.value;
    if (!ranges.length) return ranges;
    const mapped = tr.docChanged
      ? ranges.map((r) => ({ from: tr.changes.mapPos(r.from, -1), to: tr.changes.mapPos(r.to, 1) }))
      : ranges;
    const text = (r: Range) => tr.state.sliceDoc(r.from, r.to);
    const same = mapped.every((r) => text(r) === text(mapped[0]));
    return same && inside(mapped, tr.state.selection.main.head) ? mapped : [];
  },
});

// A typed or deleted edit inside one linked name is made in the others too, in the same transaction (one undo step).
// Whitespace, < > and / end the name, so they are not mirrored.
const mirror = EditorState.transactionFilter.of((tr) => {
  const ranges = tr.startState.field(linkedField, false);
  if (!ranges?.length || !tr.docChanged || !(tr.isUserEvent('input') || tr.isUserEvent('delete'))) return tr;
  let edited: Range | undefined;
  let ok = true;
  const edits: { from: number; to: number; insert: string }[] = [];
  tr.changes.iterChanges((from, to, _f, _t, inserted) => {
    const r = ranges.find((x) => x.from <= from && to <= x.to);
    const insert = inserted.toString();
    if (!r || (edited && edited !== r) || /[\s<>/]/.test(insert)) ok = false;
    else edits.push({ from: from - r.from, to: to - r.from, insert });
    edited = r;
  });
  if (!ok || !edited) return tr;
  const changes = ranges
    .filter((r) => r !== edited)
    .flatMap((r) =>
      edits.map((e) => ({
        from: tr.changes.mapPos(r.from + e.from, 1),
        to: tr.changes.mapPos(r.from + e.to, 1),
        insert: e.insert,
      })),
    );
  return [tr, { changes, sequential: true }];
});

// Editing an opening or closing tag name renames its partner at once. ask gives the linked names at the caret
// (tsserver for JSX); without it, or when it finds none, the syntax tree's HTML element is used.
export function linkedEditing(ask?: (view: EditorView, pos: number) => Promise<Range[]>) {
  const plugin = ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | undefined;
      constructor(readonly view: EditorView) {}
      update(u: ViewUpdate) {
        if (!u.selectionSet && !u.docChanged) return;
        clearTimeout(this.timer);
        const head = u.state.selection.main.head;
        if (inside(u.state.field(linkedField), head)) return;
        this.timer = setTimeout(() => void this.run(), 100);
      }
      async run() {
        const view = this.view;
        const { state } = view;
        const head = state.selection.main.head;
        let ranges = tagPair(state, head);
        if (!ranges.length && ask && state.wordAt(head)) ranges = await ask(view, head);
        if (ranges.length < 2 || view.state.doc !== state.doc || view.state.selection.main.head !== head) return;
        view.dispatch({ effects: setLinked.of(ranges) });
      }
      destroy() {
        clearTimeout(this.timer);
      }
    },
  );
  return [linkedField, mirror, plugin];
}
