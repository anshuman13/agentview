import { type Range, StateField, type EditorState } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import { type ConflictBlock, type Resolution, conflictBlocks, resolvedLines } from './conflictBlocks';

const ACTIONS: [Resolution, string][] = [
  ['current', 'Accept Current'],
  ['incoming', 'Accept Incoming'],
  ['both', 'Accept Both'],
];

function accept(view: EditorView, start: number, choice: Resolution) {
  const doc = view.state.doc;
  const block = conflictBlocks(doc.toString()).find((b) => b.start === start);
  if (!block) return;
  const lines = resolvedLines(doc.toString().split('\n'), block, choice);
  const from = doc.line(block.start).from;
  const last = doc.line(block.end);
  // An empty result also drops the line break after the block.
  const to = lines.length === 0 && last.number < doc.lines ? last.to + 1 : last.to;
  view.dispatch({ changes: { from, to, insert: lines.join('\n') }, userEvent: 'input.resolve' });
  view.focus();
}

class Actions extends WidgetType {
  constructor(readonly start: number) {
    super();
  }
  eq(other: Actions) {
    return other.start === this.start;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement('div');
    dom.className = 'cd-conflict-actions';
    ACTIONS.forEach(([choice, label], i) => {
      if (i) dom.append(' · ');
      const button = dom.appendChild(document.createElement('button'));
      button.type = 'button';
      button.textContent = label;
      button.onclick = () => accept(view, this.start, choice);
    });
    return dom;
  }
  ignoreEvent() {
    return true;
  }
}

const line = (cls: string) => Decoration.line({ class: cls });
const MARKER = line('cd-conflict-marker');
const CURRENT = line('cd-conflict-current');
const INCOMING = line('cd-conflict-incoming');
const BASE = line('cd-conflict-base');

function decorate(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = [];
  const doc = state.doc;
  const kindOf = (b: ConflictBlock, n: number) => {
    if (n === b.start || n === b.sep || n === b.end || n === b.base) return MARKER;
    if (n < (b.base ?? b.sep)) return CURRENT;
    return n < b.sep ? BASE : INCOMING;
  };
  for (const b of conflictBlocks(doc.toString())) {
    const at = doc.line(b.start).from;
    out.push(Decoration.widget({ widget: new Actions(b.start), block: true, side: -1 }).range(at));
    for (let n = b.start; n <= b.end; n++) out.push(kindOf(b, n).range(doc.line(n).from));
  }
  return Decoration.set(out, true);
}

// Merge conflict blocks in a conflicted file: the current half tinted green, the incoming half blue, and
// Accept Current · Accept Incoming · Accept Both above each block, each one undoable step.
export const conflictMarkers = StateField.define<DecorationSet>({
  create: decorate,
  update: (value, tr) => (tr.docChanged ? decorate(tr.state) : value),
  provide: (field) => EditorView.decorations.from(field),
});
