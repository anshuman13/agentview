import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { EditorSelection, EditorState, type Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { addCursorAbove, addCursorBelow, deleteLine } from '@codemirror/commands';
import { codeFolding, foldAll, foldedRanges, unfoldAll, unfoldCode } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { EDITOR_COMMANDS, VSCODE_KEYS } from './keymap';
import { foldBlockComments, foldEnclosing, foldLevels, foldRecursively, toggleFold, unfoldRecursively } from './folds';
import { showHover } from './ts/showHover';
import {
  activeEditorCommands,
  changeLanguageMode,
  clearActiveEditor,
  keyLabel,
  languageName,
  languagePick,
  setActiveEditor,
} from './commands';
import { expandHistory } from './selection';

// Runs the binding for `key` as a state command; `|` marks cursors and `[...]` selections in the doc.
function press(key: string, marked: string) {
  const ranges = [];
  let doc = '';
  for (let i = 0; i < marked.length; i++) {
    const ch = marked[i];
    if (ch === '|') ranges.push(EditorSelection.cursor(doc.length));
    else if (ch === '[') {
      const end = marked.indexOf(']', i);
      ranges.push(EditorSelection.range(doc.length, doc.length + end - i - 1));
      doc += marked.slice(i + 1, end);
      i = end;
    } else doc += ch;
  }
  let state = EditorState.create({
    doc,
    selection: EditorSelection.create(ranges),
    extensions: [EditorState.allowMultipleSelections.of(true), javascript()],
  });
  const binding = VSCODE_KEYS.find((b) => b.key === key);
  if (!binding) throw new Error(`no binding ${key}`);
  const target = {
    state,
    dispatch: (tr: Transaction) => {
      state = tr.state;
    },
  } as unknown as EditorView;
  binding.run(target);
  return { doc: state.doc.toString(), sel: state.selection.ranges.map((r) => [r.anchor, r.head]) };
}

describe('VS Code keymap', () => {
  it('adds the next occurrence and selects all occurrences', () => {
    expect(press('Mod-d', '[ab] ab ab').sel).toEqual([
      [0, 2],
      [3, 5],
    ]);
    expect(press('Mod-Shift-l', '[ab] ab ab').sel).toEqual([
      [0, 2],
      [3, 5],
      [6, 8],
    ]);
  });

  it('changes all occurrences, moves the last selection and adds cursors at line ends', () => {
    expect(press('Mod-F2', 'a|b x ab ab').sel).toEqual([
      [0, 2],
      [5, 7],
      [8, 10],
    ]);
    expect(press('Mod-k Mod-d', '[ab] x ab ab').sel).toEqual([[5, 7]]);
    expect(press('Mod-k Mod-d', 'ab x [ab] ab').sel).toEqual([[8, 10]]);
    expect(press('Mod-k Mod-d', 'ab x ab [ab]').sel).toEqual([[0, 2]]);
    expect(press('Mod-k Mod-d', '[ab] x').sel).toEqual([[0, 2]]);
    expect(press('Mod-k Mod-d', '[ab] [ab] ab').sel).toEqual([
      [0, 2],
      [6, 8],
    ]);
    expect(press('Shift-Alt-i', 'a[b\ncd\ne]f').sel).toEqual([
      [2, 2],
      [5, 5],
      [8, 8],
    ]);
  });

  it('adds and removes line comments', () => {
    expect(press('Mod-k Mod-c', 'a|\nb').doc).toBe('// a\nb');
    expect(press('Mod-k Mod-u', '// a|').doc).toBe('a');
    expect(press('Mod-k Mod-u', 'a|').doc).toBe('a');
  });

  it('moves and copies lines', () => {
    expect(press('Alt-ArrowUp', 'a\nb|').doc).toBe('b\na');
    expect(press('Alt-ArrowDown', 'a|\nb').doc).toBe('b\na');
    expect(press('Shift-Alt-ArrowUp', 'a|\nb')).toEqual({ doc: 'a\na\nb', sel: [[1, 1]] });
    expect(press('Shift-Alt-ArrowDown', 'a|\nb')).toEqual({ doc: 'a\na\nb', sel: [[3, 3]] });
  });

  it('toggles line and block comments', () => {
    expect(press('Mod-/', 'let a|;').doc).toBe('// let a;');
    expect(press('Mod-/', '// let a|;').doc).toBe('let a;');
    expect(press('Shift-Alt-a', '[let a];').doc).toBe('/* let a */;');
  });

  it('selects a line, indents and outdents', () => {
    expect(press('Mod-l', 'a|b\ncd').sel).toEqual([[0, 3]]);
    expect(press('Mod-]', 'a|').doc).toBe('  a');
    expect(press('Mod-[', '  a|').doc).toBe('a');
  });

  it('inserts a line below or above, keeping the indent', () => {
    expect(press('Mod-Enter', '  a|b')).toEqual({ doc: '  ab\n  ', sel: [[7, 7]] });
    expect(press('Mod-Shift-Enter', '  a|b')).toEqual({ doc: '  \n  ab', sel: [[2, 2]] });
    expect(press('Mod-Shift-Enter', 'x|\ny|').sel).toEqual([
      [0, 0],
      [3, 3],
    ]);
  });

  it('goes to the matching bracket and trims trailing whitespace', () => {
    expect(press('Mod-Shift-\\', 'f(|a, b)').sel).toEqual([[6, 6]]);
    expect(press('Mod-k Mod-x', 'a  \n\tb\t|\nc')).toEqual({ doc: 'a\n\tb\nc', sel: [[4, 4]] });
  });

  it('expands the selection by syntax node and shrinks it back', () => {
    const doc = 'f(a + b);';
    let state = EditorState.create({
      doc,
      selection: { anchor: 2 },
      extensions: [javascript(), expandHistory],
    });
    const run = (key: string) =>
      VSCODE_KEYS.find((b) => b.key === key)?.run({
        state,
        dispatch: (tr: Transaction) => {
          state = tr.state;
        },
      } as unknown as EditorView);
    const sel = () => [state.selection.main.from, state.selection.main.to];
    run('Ctrl-Shift-Mod-ArrowRight');
    expect(sel()).toEqual([2, 3]);
    run('Ctrl-Shift-Mod-ArrowRight');
    expect(sel()).toEqual([2, 7]);
    run('Ctrl-Shift-Mod-ArrowLeft');
    expect(sel()).toEqual([2, 3]);
    run('Ctrl-Shift-Mod-ArrowLeft');
    expect(sel()).toEqual([2, 2]);
    expect(run('Ctrl-Shift-Mod-ArrowLeft')).toBe(false);
  });

  it('opens Change Language Mode and saves all', () => {
    const run = (key: string) => VSCODE_KEYS.find((b) => b.key === key)?.run;
    expect(run('Mod-k m')).toBe(changeLanguageMode);
    expect(languagePick.get()).toBe(false);
    changeLanguageMode();
    expect(languagePick.get()).toBe(true);
    languagePick.set(false);
    expect(EDITOR_COMMANDS.find((c) => c.id === 'editor:saveAll')?.key).toBe('⌥⌘S');
    expect(keyLabel('Ctrl-Shift-Mod-ArrowRight')).toBe('⌃⇧⌘→');
    expect(languageName('ts')).toBe('TypeScript');
    expect(languageName('plaintext')).toBe('Plain Text');
  });

  it('maps the view commands to cursor and fold keys', () => {
    const run = (key: string) => VSCODE_KEYS.find((b) => b.key === key)?.run;
    expect(run('Mod-Alt-ArrowUp')).toBe(addCursorAbove);
    expect(run('Mod-Alt-ArrowDown')).toBe(addCursorBelow);
    expect(run('Mod-Shift-k')).toBe(deleteLine);
    expect(run('Mod-Alt-]')).toBe(unfoldCode);
    expect(run('Mod-k Mod-0')).toBe(foldAll);
    expect(run('Mod-k Mod-j')).toBe(unfoldAll);
    expect(run('Mod-k Mod-[')).toBe(foldRecursively);
    expect(run('Mod-k Mod-]')).toBe(unfoldRecursively);
    expect(run('Mod-k Mod-l')).toBe(toggleFold);
    expect(run('Mod-k Mod-/')).toBe(foldBlockComments);
    expect(run('Mod-k Mod-i')).toBe(showHover);
    for (let n = 1; n <= 7; n++) expect(run(`Mod-k Mod-${n}`)).toBeDefined();
    expect(EDITOR_COMMANDS.find((c) => c.id === 'editor:foldLevel3')?.key).toBe('⌘K ⌘3');
    expect(EDITOR_COMMANDS.find((c) => c.id === 'editor:showHover')?.key).toBe('⌘K ⌘I');
  });

  it('lists every binding once as a palette command with its key', () => {
    const keyed = VSCODE_KEYS.filter((b) => b.key);
    expect(new Set(keyed.map((b) => b.key)).size).toBe(keyed.length);
    expect(VSCODE_KEYS.every((b) => b.key || b.id)).toBe(true);
    expect(EDITOR_COMMANDS).toHaveLength(VSCODE_KEYS.filter((b) => b.id && !b.id.startsWith('workbench.')).length);
    expect(keyLabel('Mod-Shift-k')).toBe('⇧⌘K');
    expect(keyLabel('Shift-Alt-ArrowUp')).toBe('⌥⇧↑');
    expect(keyLabel('Mod-k Mod-0')).toBe('⌘K ⌘0');
    expect(keyLabel('Mod-/')).toBe('⌘/');
    expect(keyLabel('Mod-Alt-[')).toBe('⌥⌘[');
  });
});

describe('editor commands in the palette', () => {
  it('lists them only while an editor is published', () => {
    const view = {} as EditorView;
    expect(activeEditorCommands()).toEqual([]);
    setActiveEditor(view, EDITOR_COMMANDS);
    expect(activeEditorCommands().map((c) => c.label)).toContain('Editor: Toggle Line Comment');
    expect(activeEditorCommands().map((c) => c.label)).toContain('File: Revert File');
    const listed = activeEditorCommands().length;
    clearActiveEditor({} as EditorView);
    expect(activeEditorCommands()).toHaveLength(listed);
    clearActiveEditor(view);
    expect(activeEditorCommands()).toEqual([]);
  });
});

describe('fold', () => {
  it('folds the innermost block around the caret', () => {
    const doc = 'class A {\n  f() {\n    return 1;\n  }\n}\n';
    let state = EditorState.create({
      doc,
      selection: { anchor: doc.indexOf('return') },
      extensions: [javascript(), codeFolding()],
    });
    const dispatch = (tr: Transaction) => {
      state = tr.state;
    };
    expect(foldEnclosing({ state, dispatch })).toBe(true);
    const folds: [number, number][] = [];
    foldedRanges(state).between(0, doc.length, (from, to) => {
      folds.push([from, to]);
    });
    expect(folds).toEqual([[doc.indexOf('{\n    ') + 1, doc.indexOf('  }') + 2]]);
    expect(VSCODE_KEYS.find((b) => b.key === 'Mod-Alt-[')?.run).toBe(foldEnclosing as never);
  });

  const nested = [
    'class A {',
    '  f() {',
    '    if (x) {',
    '      return 1;',
    '    }',
    '  }',
    '  /*',
    '   * g',
    '   */',
    '  g() {',
    '    return 2;',
    '  }',
    '}',
    '',
  ].join('\n');
  const folded = (key: string, at = 0) => {
    let state = EditorState.create({
      doc: nested,
      selection: { anchor: at },
      extensions: [javascript({ typescript: true }), codeFolding()],
    });
    const run = VSCODE_KEYS.find((b) => b.key === key)?.run;
    for (const _ of [0, 1].slice(0, key === 'Mod-k Mod-l' ? 2 : 1))
      run?.({ state, dispatch: (tr: Transaction) => (state = tr.state) } as unknown as EditorView);
    const lines: number[] = [];
    foldedRanges(state).between(0, nested.length, (from) => {
      lines.push(state.doc.lineAt(from).number);
    });
    return { lines, state };
  };

  it('folds by nesting level on a TS sample, skipping the block holding the caret', () => {
    const state = EditorState.create({ doc: nested, extensions: [javascript({ typescript: true })] });
    expect(foldLevels(state).map((r) => [state.doc.lineAt(r.from).number, r.level])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
      [7, 2],
      [10, 2],
    ]);
    expect(folded('Mod-k Mod-1').lines).toEqual([]);
    expect(folded('Mod-k Mod-2').lines).toEqual([2, 7, 10]);
    expect(folded('Mod-k Mod-2', nested.indexOf('return 2')).lines).toEqual([2, 7]);
    expect(folded('Mod-k Mod-3').lines).toEqual([3]);
    expect(folded('Mod-k Mod-1', nested.length).lines).toEqual([1]);
  });

  it('folds recursively, toggles and folds block comments', () => {
    expect(folded('Mod-k Mod-[', nested.indexOf('f()')).lines).toEqual([2, 3]);
    expect(folded('Mod-k Mod-l', nested.indexOf('return 1')).lines).toEqual([]);
    expect(folded('Mod-k Mod-/').lines).toEqual([7]);
  });
});

it('keyboard.md lists the editor commands', () => {
  const doc = readFileSync(new URL('../../../../docs/features/keyboard.md', import.meta.url), 'utf8');
  const rows = doc
    .split('\n## Editor\n')[1]
    .split('\n## ')[0]
    .split('\n')
    .filter((l) => l.startsWith('| ') && !l.startsWith('| Key |') && !l.startsWith('| ---'));
  expect(rows).toEqual(EDITOR_COMMANDS.map((c) => `| ${c.key || '-'} | ${c.label.replace('Editor: ', '')} |`));
});
