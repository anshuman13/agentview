import { describe, expect, it } from 'bun:test';
import { keyConflicts, normalKey } from './keybindings';
import { WORKBENCH_KEYS } from './workbenchKeys';

const bindings = [
  { id: 'a', key: 'Mod-d', label: 'A' },
  { id: 'b', key: 'Mod-k Mod-f', label: 'B' },
  { key: 'Mod-g', label: 'Alias' },
  { id: 'c', label: 'No key' },
];

describe('keybindings', () => {
  it('names the same key, a chord it starts and a chord prefix as conflicts', () => {
    expect(keyConflicts(bindings, 'c', 'Shift-Mod-G')).toEqual([]);
    expect(keyConflicts(bindings, 'c', 'Mod-g')).toEqual(['Alias']);
    expect(keyConflicts(bindings, 'c', 'Mod-k')).toEqual(['B']);
    expect(keyConflicts(bindings, 'c', 'Mod-d Mod-x')).toEqual(['A']);
    expect(keyConflicts(bindings, 'a', 'Mod-d')).toEqual([]);
    expect(normalKey('Mod-Shift-K Mod-Alt-ArrowUp')).toBe('Shift-Mod-k Alt-Mod-ArrowUp');
  });
});

describe('workbench keys', () => {
  it('reports clashes across editor and workbench keys', () => {
    expect(keyConflicts([...bindings, ...WORKBENCH_KEYS], 'workbench.quickOpen', 'Mod-d')).toEqual(['A']);
    expect(keyConflicts([...bindings, ...WORKBENCH_KEYS], 'a', 'Mod-p')).toEqual(['Go to File']);
  });
});
