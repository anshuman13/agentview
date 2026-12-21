import { describe, expect, it } from 'bun:test';
import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState, Text } from '@codemirror/state';
import { wordSource } from './wordCompletions';
import { regionEnd } from './regionFolds';

function suggest(doc: string, others: string[] = [], explicit = false) {
  const pos = doc.indexOf('|');
  const state = EditorState.create({ doc: doc.replace('|', '') });
  return wordSource(new CompletionContext(state, pos, explicit), () => others);
}

describe('wordSource', () => {
  it('needs two letters while typing, any position on Ctrl+Space', () => {
    expect(suggest('alpha a|')).toBeNull();
    expect(suggest('alpha |')).toBeNull();
    expect(suggest('alpha |', [], true)?.options.map((o) => o.label)).toEqual(['alpha']);
  });
});

describe('regionEnd', () => {
  const doc = (lines: string[]) => Text.of(lines);

  it('closes a // #region at its #endregion, counting nested regions', () => {
    const d = doc(['// #region outer', 'a', '  // #region inner', 'b', '  // #endregion', '// #endregion', 'c']);
    expect(regionEnd(d, 1)).toBe(6);
    expect(regionEnd(d, 3)).toBe(5);
    expect(regionEnd(d, 2)).toBeNull();
  });
});
