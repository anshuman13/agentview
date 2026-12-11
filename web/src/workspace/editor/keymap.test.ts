import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { EditorSelection, EditorState, type Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { addCursorAbove, addCursorBelow, deleteLine } from '@codemirror/commands';
import { codeFolding, foldAll, foldedRanges, unfoldAll, unfoldCode } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { EDITOR_COMMANDS, VSCODE_KEYS, foldEnclosing } from './keymap';
import { activeEditorCommands, clearActiveEditor, keyLabel, setActiveEditor } from './commands';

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

  it('maps the view commands to cursor and fold keys', () => {
    const run = (key: string) => VSCODE_KEYS.find((b) => b.key === key)?.run;
    expect(run('Mod-Alt-ArrowUp')).toBe(addCursorAbove);
    expect(run('Mod-Alt-ArrowDown')).toBe(addCursorBelow);
    expect(run('Mod-Shift-k')).toBe(deleteLine);
    expect(run('Mod-Alt-]')).toBe(unfoldCode);
    expect(run('Mod-k Mod-0')).toBe(foldAll);
    expect(run('Mod-k Mod-j')).toBe(unfoldAll);
  });

  it('lists every binding once as a palette command with its key', () => {
    expect(new Set(VSCODE_KEYS.map((b) => b.key)).size).toBe(VSCODE_KEYS.length);
    expect(EDITOR_COMMANDS).toHaveLength(VSCODE_KEYS.filter((b) => b.id).length);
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
    clearActiveEditor({} as EditorView);
    expect(activeEditorCommands()).toHaveLength(EDITOR_COMMANDS.length);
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
});

it('keyboard.md lists the editor commands', () => {
  const doc = readFileSync(new URL('../../../../docs/features/keyboard.md', import.meta.url), 'utf8');
  const rows = doc
    .split('\n## Editor\n')[1]
    .split('\n## ')[0]
    .split('\n')
    .filter((l) => l.startsWith('| ') && !l.startsWith('| Key |') && !l.startsWith('| ---'));
  expect(rows).toEqual(EDITOR_COMMANDS.map((c) => `| ${c.key} | ${c.label.replace('Editor: ', '')} |`));
});
