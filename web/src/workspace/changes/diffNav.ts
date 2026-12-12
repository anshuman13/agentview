import { goToNextChunk, goToPreviousChunk } from '@codemirror/merge';
import { Prec } from '@codemirror/state';
import { type EditorView, keymap } from '@codemirror/view';
import { toast } from '../../ui';
import { addEditorCommands, keyLabel } from '../editor/commands';
import { keyOverrides, withOverrides } from '../editor/keys/keybindings';

const step = (dir: 1 | -1) => (view: EditorView) => {
  if ((dir > 0 ? goToNextChunk : goToPreviousChunk)(view)) return true;
  toast('No other differences here');
  return true;
};

// F7 / Shift+F7 step through the hunks of any diff view (inline, split, Compare with Saved or Selected), wrapping
// around; Alt+F5 does the same there, as in the file view's change gutter. Merge's chunks are never collapsed.
export const DIFF_KEYS = [
  { key: 'F7', run: step(1), id: 'nextDifference', label: 'Go to Next Difference' },
  { key: 'Shift-F7', run: step(-1), id: 'previousDifference', label: 'Go to Previous Difference' },
  { key: 'Alt-F5', run: step(1), id: 'nextDifferenceAlt', label: 'Go to Next Difference' },
  { key: 'Shift-Alt-F5', run: step(-1), id: 'previousDifferenceAlt', label: 'Go to Previous Difference' },
];

export const diffNavKeys = () => Prec.high(keymap.of(withOverrides(DIFF_KEYS, keyOverrides.get())));

addEditorCommands(
  DIFF_KEYS.slice(0, 2).map((k) => ({
    id: `editor:${k.id}`,
    label: `Editor: ${k.label}`,
    key: keyLabel(k.key),
    run: k.run,
  })),
);
