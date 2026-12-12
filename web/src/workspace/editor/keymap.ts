import { Compartment, EditorSelection, EditorState, Prec, type StateCommand } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  rectangularSelection,
  type Command,
} from '@codemirror/view';
import {
  addCursorAbove,
  addCursorBelow,
  copyLineDown,
  copyLineUp,
  cursorMatchingBracket,
  deleteLine,
  indentLess,
  indentMore,
  moveLineDown,
  moveLineUp,
  lineComment,
  lineUncomment,
  selectLine,
  toggleBlockComment,
  toggleComment,
} from '@codemirror/commands';
import {
  bracketMatching,
  codeFolding,
  foldAll,
  foldGutter,
  indentOnInput,
  unfoldAll,
  unfoldCode,
} from '@codemirror/language';
import {
  closeSearchPanel,
  highlightSelectionMatches,
  selectNextOccurrence,
  selectSelectionMatches,
} from '@codemirror/search';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { configureFormatter, formatDocument, formatSelection, formatWith } from './save/format';
import { indentGuides } from './decor/indentGuides';
import {
  findNextMatch,
  findPreviousMatch,
  openFind,
  openGoToLine,
  openReplace,
  toggleFindInSelection,
  useSelectionForFind,
} from './find/find';
import { changeLanguageMode, keyLabel, type EditorCommand } from './commands';
import { changeEol } from './save/eol';
import { changeEncoding } from './save/encoding';
import { keyOverrides, openKeybindings, withOverrides } from './keys/keybindings';
import { saveAll } from './save/saveActions';
import { keepFile, openPreviewToSide } from './tabs/tabStore';
import { getState } from '../../app/store';
import {
  addCursorsToLineEnds,
  changeAllOccurrences,
  expandHistory,
  expandSelection,
  moveSelectionToNextMatch,
  shrinkSelection,
} from './selection';
import { command } from '../../ui/util';
import { trimTrailingWhitespace } from './decor/whitespace';
import { regionFolds } from './regionFolds';
import { foldBlockComments, foldEnclosing, foldLevel, foldRecursively, toggleFold, unfoldRecursively } from './folds';
import { showHover } from './ts/showHover';
import {
  deleteDuplicateLines,
  duplicateSelection,
  joinLines,
  sortLinesAscending,
  sortLinesDescending,
  toLowerCase,
  toTitleCase,
  toUpperCase,
} from './textTransforms';

// A blank line above or below each cursor's line with the caret on it at that line's indent (VS Code's
// Cmd+Shift+Enter and Cmd+Enter).
const insertLine =
  (below: boolean): StateCommand =>
  ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const changes = state.changeByRange((range) => {
      const line = state.doc.lineAt(range.head);
      const indent = /^[ \t]*/.exec(line.text)?.[0] ?? '';
      const at = below ? line.to : line.from;
      const insert = below ? `${state.lineBreak}${indent}` : `${indent}${state.lineBreak}`;
      return {
        changes: { from: at, insert },
        range: EditorSelection.cursor(at + indent.length + (below ? state.lineBreak.length : 0)),
      };
    });
    dispatch(state.update(changes, { scrollIntoView: true, userEvent: 'input' }));
    return true;
  };
export const insertLineBelow = insertLine(true);
export const insertLineAbove = insertLine(false);

const runSaveAll = () => {
  void saveAll();
  return true;
};

// The shown file's Word wrap toggle (CodePane), whatever the Word wrap setting.
const toggleWordWrap = () => {
  command('editor:toggleWrap');
  return true;
};

const keepEditor = () => {
  keepFile(getState().ui.openFile);
  return true;
};

export type Binding = { key?: string; run: Command; id?: string; label?: string; stopPropagation?: boolean };

// Find, Replace and Go to Line; also bound in the read-only diff, where the widget hides Replace.
export const FIND_KEYS: Binding[] = [
  { key: 'Mod-f', run: openFind, id: 'find', label: 'Find' },
  { key: 'Mod-Alt-f', run: openReplace, id: 'replace', label: 'Replace' },
  { key: 'F3', run: findNextMatch, id: 'findNext', label: 'Find Next' },
  { key: 'Shift-F3', run: findPreviousMatch, id: 'findPrevious', label: 'Find Previous' },
  { key: 'Ctrl-g', run: openGoToLine, id: 'goToLine', label: 'Go to Line/Column...' },
  { key: 'Mod-g', run: findNextMatch, label: 'Find Next' },
  { key: 'Shift-Mod-g', run: findPreviousMatch, label: 'Find Previous' },
  {
    key: 'Mod-e',
    run: useSelectionForFind,
    id: 'findWithSelection',
    label: 'Use Selection for Find',
    stopPropagation: true,
  },
  {
    key: 'Mod-Alt-l',
    run: (view) => toggleFindInSelection(view),
    id: 'findInSelection',
    label: 'Toggle Find in Selection',
  },
  { key: 'Escape', run: closeSearchPanel, label: 'Close Find' },
];

// VS Code's default keys (Mod is Cmd on a Mac, Ctrl elsewhere); placed before CodeMirror's defaultKeymap. A binding
// with an id is also an editor command in the palette (commands.ts); one without a key is only there.
export const VSCODE_KEYS: Binding[] = [
  { key: 'Mod-d', run: selectNextOccurrence, id: 'addNext', label: 'Add Selection To Next Find Match' },
  { key: 'Mod-Shift-l', run: selectSelectionMatches, id: 'selectAll', label: 'Select All Occurrences' },
  { key: 'Mod-F2', run: changeAllOccurrences, id: 'changeAll', label: 'Change All Occurrences' },
  {
    key: 'Mod-k Mod-d',
    run: moveSelectionToNextMatch,
    id: 'moveToNext',
    label: 'Move Last Selection to Next Find Match',
  },
  { key: 'Shift-Alt-i', run: addCursorsToLineEnds, id: 'cursorsLineEnds', label: 'Add Cursors to Line Ends' },
  { key: 'Mod-Alt-ArrowUp', run: addCursorAbove, id: 'cursorAbove', label: 'Add Cursor Above' },
  { key: 'Mod-Alt-ArrowDown', run: addCursorBelow, id: 'cursorBelow', label: 'Add Cursor Below' },
  { key: 'Alt-ArrowUp', run: moveLineUp, id: 'moveUp', label: 'Move Line Up' },
  { key: 'Alt-ArrowDown', run: moveLineDown, id: 'moveDown', label: 'Move Line Down' },
  { key: 'Shift-Alt-ArrowUp', run: copyLineUp, id: 'copyUp', label: 'Copy Line Up' },
  { key: 'Shift-Alt-ArrowDown', run: copyLineDown, id: 'copyDown', label: 'Copy Line Down' },
  { key: 'Mod-Shift-k', run: deleteLine, id: 'deleteLine', label: 'Delete Line' },
  { key: 'Mod-/', run: toggleComment, id: 'comment', label: 'Toggle Line Comment' },
  { key: 'Mod-k Mod-c', run: lineComment, id: 'addComment', label: 'Add Line Comment' },
  { key: 'Mod-k Mod-u', run: lineUncomment, id: 'removeComment', label: 'Remove Line Comment' },
  { key: 'Shift-Alt-a', run: toggleBlockComment, id: 'blockComment', label: 'Toggle Block Comment' },
  { key: 'Mod-l', run: selectLine, id: 'selectLine', label: 'Expand Line Selection' },
  { key: 'Mod-]', run: indentMore, id: 'indent', label: 'Indent Line' },
  { key: 'Mod-[', run: indentLess, id: 'outdent', label: 'Outdent Line' },
  { key: 'Mod-Enter', run: insertLineBelow, id: 'lineBelow', label: 'Insert Line Below' },
  { key: 'Mod-Shift-Enter', run: insertLineAbove, id: 'lineAbove', label: 'Insert Line Above' },
  { key: 'Mod-Alt-[', run: foldEnclosing, id: 'fold', label: 'Fold' },
  { key: 'Mod-Alt-]', run: unfoldCode, id: 'unfold', label: 'Unfold' },
  { key: 'Mod-k Mod-0', run: foldAll, id: 'foldAll', label: 'Fold All' },
  { key: 'Mod-k Mod-j', run: unfoldAll, id: 'unfoldAll', label: 'Unfold All' },
  { key: 'Mod-k Mod-[', run: foldRecursively, id: 'foldRecursively', label: 'Fold Recursively' },
  { key: 'Mod-k Mod-]', run: unfoldRecursively, id: 'unfoldRecursively', label: 'Unfold Recursively' },
  { key: 'Mod-k Mod-l', run: toggleFold, id: 'toggleFold', label: 'Toggle Fold' },
  ...[1, 2, 3, 4, 5, 6, 7].map((n) => ({
    key: `Mod-k Mod-${n}`,
    run: foldLevel(n),
    id: `foldLevel${n}`,
    label: `Fold Level ${n}`,
  })),
  { key: 'Mod-k Mod-/', run: foldBlockComments, id: 'foldComments', label: 'Fold All Block Comments' },
  { key: 'Mod-k Mod-i', run: showHover, id: 'showHover', label: 'Show Hover' },
  { key: 'Shift-Alt-f', run: formatDocument, id: 'format', label: 'Format Document' },
  { key: 'Mod-k Mod-f', run: formatSelection, id: 'formatSelection', label: 'Format Selection' },
  { run: formatWith, id: 'formatWith', label: 'Format Document With...' },
  { run: configureFormatter, id: 'configureFormatter', label: 'Configure Default Formatter...' },
  { key: 'Mod-Alt-s', run: runSaveAll, id: 'saveAll', label: 'Save All' },
  { key: 'Ctrl-Shift-Mod-ArrowRight', run: expandSelection, id: 'expand', label: 'Expand Selection' },
  { key: 'Ctrl-Shift-Mod-ArrowLeft', run: shrinkSelection, id: 'shrink', label: 'Shrink Selection' },
  { key: 'Mod-Shift-\\', run: cursorMatchingBracket, id: 'goToBracket', label: 'Go to Bracket' },
  { key: 'Mod-k Mod-x', run: trimTrailingWhitespace, id: 'trim', label: 'Trim Trailing Whitespace' },
  { key: 'Mod-k m', run: changeLanguageMode, id: 'language', label: 'Change Language Mode' },
  { key: 'Mod-k Enter', run: keepEditor, id: 'keepEditor', label: 'Keep Editor' },
  { key: 'Mod-k v', run: openPreviewToSide, id: 'previewToSide', label: 'Markdown: Open Preview to the Side' },
  { key: 'Alt-z', run: toggleWordWrap, id: 'toggleWrap', label: 'Toggle Word Wrap' },
  { key: 'Ctrl-j', run: joinLines, id: 'joinLines', label: 'Join Lines' },
  {
    key: 'Mod-k Mod-s',
    run: openKeybindings,
    id: 'workbench.keybindings',
    label: 'Preferences: Open Keyboard Shortcuts',
  },
  { run: changeEol, id: 'eol', label: 'Change End of Line Sequence' },
  { run: changeEncoding, id: 'encoding', label: 'Change File Encoding' },
  { run: sortLinesAscending, id: 'sortAscending', label: 'Sort Lines Ascending' },
  { run: sortLinesDescending, id: 'sortDescending', label: 'Sort Lines Descending' },
  { run: deleteDuplicateLines, id: 'deleteDuplicates', label: 'Delete Duplicate Lines' },
  { run: toUpperCase, id: 'upperCase', label: 'Transform to Uppercase' },
  { run: toLowerCase, id: 'lowerCase', label: 'Transform to Lowercase' },
  { run: toTitleCase, id: 'titleCase', label: 'Transform to Title Case' },
  { run: duplicateSelection, id: 'duplicateSelection', label: 'Duplicate Selection' },
  ...FIND_KEYS,
];

function chevron(open: boolean) {
  const el = document.createElement('span');
  el.className = `cd-fold${open ? '' : ' cd-folded'}`;
  el.textContent = '›';
  return el;
}

// macOS types a character for Alt+letter, so CodeMirror never matches 'Shift-Alt-f'; these run by physical key.
export const altLetters = (bindings: { key?: string; run?: (view: EditorView) => boolean }[]) =>
  Prec.highest(
    EditorView.domEventHandlers({
      keydown(e, view) {
        if (!e.altKey || e.metaKey || e.ctrlKey || !/^Key[A-Z]$/.test(e.code)) return false;
        const key = `${e.shiftKey ? 'Shift-' : ''}Alt-${e.code.slice(3).toLowerCase()}`;
        const binding = bindings.find((b) => b.key === key);
        if (!binding?.run?.(view)) return false;
        e.preventDefault();
        return true;
      },
    }),
  );

// The keys with the Keyboard Shortcuts page's changes; a compartment each, so a change rebinds mounted views.
const editKeys = new Compartment();
const findKeys = new Compartment();
// A changed command's old key does nothing, so CodeMirror's default keymap (⇧⌘K Delete Line too) does not run it.
const editKeymap = () => {
  const overrides = keyOverrides.get();
  const freed = VSCODE_KEYS.flatMap((b) => (b.id && overrides[b.id] && b.key ? [{ key: b.key, run: () => true }] : []));
  const bindings = [...withOverrides(VSCODE_KEYS, overrides), ...freed];
  return [keymap.of([...bindings, ...closeBracketsKeymap]), altLetters(bindings)];
};
const findKeymap = () => keymap.of(withOverrides(FIND_KEYS, keyOverrides.get()));
// Find, Replace and Go to Line for a read-only view.
export const findKeyBindings = () => findKeys.of(findKeymap());
export const rebindKeys = (view: EditorView) =>
  view.dispatch({ effects: [editKeys.reconfigure(editKeymap()), findKeys.reconfigure(findKeymap())] });

// The editable file view: the VS Code keys, multi-cursor (Alt+click, rectangular drag), folding, brackets, active
// line, selection matches and indent guides.
export const vscodeEditing = () => [
  editKeys.of(editKeymap()),
  EditorState.allowMultipleSelections.of(true),
  expandHistory,
  drawSelection(),
  EditorView.clickAddsSelectionRange.of((e) => e.altKey),
  rectangularSelection({ eventFilter: (e) => e.altKey && e.shiftKey }),
  codeFolding({ placeholderText: '⋯' }),
  regionFolds,
  foldGutter({ markerDOM: chevron }),
  bracketMatching(),
  closeBrackets(),
  indentOnInput(),
  highlightActiveLine(),
  highlightActiveLineGutter(),
  highlightSelectionMatches(),
  indentGuides,
];

// The editor actions the palette lists while a file is shown; label and key come from the bindings above. A workbench
// id (⌘K ⌘S) only shares the workbench key's change.
export const EDITOR_COMMANDS: EditorCommand[] = VSCODE_KEYS.flatMap((b) =>
  b.id && b.label && !b.id.startsWith('workbench.')
    ? [{ id: `editor:${b.id}`, label: `Editor: ${b.label}`, key: b.key ? keyLabel(b.key) : '', run: b.run }]
    : [],
);
