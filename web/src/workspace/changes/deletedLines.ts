import { getChunks, getOriginalDoc } from '@codemirror/merge';
import type { EditorState } from '@codemirror/state';
import { GutterMarker, lineNumberWidgetMarker } from '@codemirror/view';

// Old line numbers of the removed lines a deleted chunk at `pos` shows, or null when no lines were removed there.
export const deletedLineNumbers = (state: EditorState, pos: number): number[] | null => {
  const chunk = getChunks(state)?.chunks.find((c) => c.fromB === pos && c.fromA < c.toA);
  if (!chunk) return null;
  const doc = getOriginalDoc(state);
  const first = doc.lineAt(chunk.fromA).number;
  const last = doc.lineAt(chunk.endA).number;
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
};

class OldNumbers extends GutterMarker {
  constructor(readonly numbers: number[]) {
    super();
  }
  eq(other: OldNumbers) {
    return other.numbers.join() === this.numbers.join();
  }
  toDOM() {
    const dom = document.createElement('div');
    for (const n of this.numbers) dom.appendChild(document.createElement('div')).textContent = String(n);
    return dom;
  }
}

// The inline diff numbers its removed lines in the line number gutter, like the old side of side by side.
export const deletedLineGutter = lineNumberWidgetMarker.of((view, _widget, block) => {
  const numbers = deletedLineNumbers(view.state, block.from);
  return numbers ? new OldNumbers(numbers) : null;
});
