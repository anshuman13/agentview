import { describe, expect, it } from 'bun:test';
import { activeEditorCommands, clearActiveEditor, setActiveEditor } from '../commands';
import { EDITOR_COMMANDS, VSCODE_KEYS } from '../keymap';
import { keyConflicts, keyOverrides, normalKey, setKeyOverride, strokeOf, withOverrides } from './keybindings';
import type { EditorView } from '@codemirror/view';
import { commandStroke, isWorkbenchKey, keyRows, startsChord, WORKBENCH_KEYS, workbenchKey } from './workbenchKeys';

const bindings = [
  { id: 'a', key: 'Mod-d', label: 'A' },
  { id: 'b', key: 'Mod-k Mod-f', label: 'B' },
  { key: 'Mod-g', label: 'Alias' },
  { id: 'c', label: 'No key' },
];

describe('keybindings', () => {
  it('swaps overridden keys in by id and leaves the rest', () => {
    const merged = withOverrides(bindings, { a: 'Mod-Shift-d', c: 'Ctrl-u', gone: 'F9' });
    expect(merged.map((b) => b.key)).toEqual(['Mod-Shift-d', 'Mod-k Mod-f', 'Mod-g', 'Ctrl-u']);
    expect(merged[1]).toBe(bindings[1]);
  });

  it('names the same key, a chord it starts and a chord prefix as conflicts', () => {
    expect(keyConflicts(bindings, 'c', 'Shift-Mod-G')).toEqual([]);
    expect(keyConflicts(bindings, 'c', 'Mod-g')).toEqual(['Alias']);
    expect(keyConflicts(bindings, 'c', 'Mod-k')).toEqual(['B']);
    expect(keyConflicts(bindings, 'c', 'Mod-d Mod-x')).toEqual(['A']);
    expect(keyConflicts(bindings, 'a', 'Mod-d')).toEqual([]);
    expect(normalKey('Mod-Shift-K Mod-Alt-ArrowUp')).toBe('Shift-Mod-k Alt-Mod-ArrowUp');
  });

  it('records a stroke by physical key', () => {
    const e = { key: 'å', code: 'KeyA', metaKey: false, ctrlKey: false, altKey: true, shiftKey: true };
    expect(strokeOf(e, true)).toBe('Shift-Alt-a');
    expect(strokeOf({ ...e, key: '/', code: 'Slash', altKey: false, shiftKey: false, metaKey: true }, true)).toBe(
      'Mod-/',
    );
    expect(strokeOf({ ...e, key: 'k', code: 'KeyK', altKey: false, shiftKey: false, ctrlKey: true }, false)).toBe(
      'Mod-k',
    );
    expect(strokeOf({ ...e, key: 'Shift', code: 'ShiftLeft' }, true)).toBeNull();
  });

  it('shows a changed key in the palette and resets it', () => {
    const view = {} as EditorView;
    setActiveEditor(view, EDITOR_COMMANDS);
    const keyOf = () => activeEditorCommands().find((c) => c.id === 'editor:deleteLine')?.key;
    expect(keyOf()).toBe('⇧⌘K');
    setKeyOverride('deleteLine', 'Mod-k Mod-d');
    expect(keyOf()).toBe('⌘K ⌘D');
    expect(withOverrides(VSCODE_KEYS, keyOverrides.get()).find((b) => b.id === 'deleteLine')?.key).toBe('Mod-k Mod-d');
    setKeyOverride('deleteLine', null);
    expect(keyOf()).toBe('⇧⌘K');
    expect(keyOverrides.get()).toEqual({});
    clearActiveEditor(view);
  });
});

describe('workbench keys', () => {
  it('lists editor rows then workbench rows, each with its overridden key', () => {
    const rows = keyRows([...bindings, { id: 'workbench.keybindings', key: 'Mod-k Mod-s', label: 'Shared' }], {
      a: 'Mod-u',
      'workbench.quickOpen': 'Alt-Mod-g',
    });
    expect(rows.slice(0, 3).map((r) => [r.id, r.key, r.when, r.user])).toEqual([
      ['a', 'Mod-u', 'Editor', true],
      ['b', 'Mod-k Mod-f', 'Editor', false],
      ['c', '', 'Editor', false],
    ]);
    expect(rows.filter((r) => r.id === 'workbench.keybindings')).toHaveLength(1);
    expect(rows.find((r) => r.id === 'workbench.quickOpen')).toMatchObject({
      key: 'Alt-Mod-g',
      when: 'Workbench',
      user: true,
    });
    expect(rows.find((r) => r.id === 'workbench.palette')).toMatchObject({ key: 'Shift-Mod-p', user: false });
  });

  it('matches pressed strokes against the overridden key', () => {
    const overrides = { 'workbench.quickOpen': 'Alt-Mod-g', 'workbench.split': 'Mod-k Mod-\\' };
    expect(isWorkbenchKey('Mod-p', 'workbench.quickOpen', overrides)).toBe(false);
    expect(isWorkbenchKey('Mod-Alt-g', 'workbench.quickOpen', overrides)).toBe(true);
    expect(isWorkbenchKey('Mod-p', 'workbench.quickOpen', {})).toBe(true);
    expect(isWorkbenchKey('Mod-k Mod-\\', 'workbench.split', overrides)).toBe(true);
    expect(startsChord('Mod-k', overrides)).toBe(true);
    expect(startsChord('Mod-u', overrides)).toBe(false);
    expect(workbenchKey('workbench.palette', overrides)).toBe('Shift-Mod-p');
  });

  it('reports clashes across editor and workbench keys', () => {
    expect(keyConflicts([...bindings, ...WORKBENCH_KEYS], 'workbench.quickOpen', 'Mod-d')).toEqual(['A']);
    expect(keyConflicts([...bindings, ...WORKBENCH_KEYS], 'a', 'Mod-p')).toEqual(['Go to File']);
  });

  it('takes only strokes with a modifier as commands', () => {
    const key = (k: string, code: string, mods: Partial<KeyboardEvent> = {}) =>
      ({ key: k, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;
    expect(commandStroke(key('p', 'KeyP'), true)).toBeNull();
    expect(commandStroke(key('π', 'KeyP', { altKey: true, metaKey: true }), true)).toBe('Alt-Mod-p');
  });
});
