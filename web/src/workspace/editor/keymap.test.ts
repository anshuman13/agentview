import { describe, expect, it } from 'bun:test';
import { EditorState, type Transaction } from '@codemirror/state';
import { codeFolding, foldedRanges } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { EDITOR_COMMANDS, VSCODE_KEYS } from './keymap';
import { foldEnclosing } from './folds';
import { keyLabel } from './commands';

describe('VS Code keymap', () => {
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
