import { describe, expect, it } from 'bun:test';
import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState, Text } from '@codemirror/state';
import { bufferWords, wordSource } from './wordCompletions';
import { regionEnd } from './regionFolds';

function suggest(doc: string, others: string[] = [], explicit = false) {
  const pos = doc.indexOf('|');
  const state = EditorState.create({ doc: doc.replace('|', '') });
  return wordSource(new CompletionContext(state, pos, explicit), () => others);
}

describe('wordSource', () => {
  it('lists this buffer then other buffers, without the word being typed', () => {
    const r = suggest('alpha beta\nalp| gamma', ['delta alpha zeta']);
    expect(r?.from).toBe(11);
    expect(r?.options.map((o) => o.label)).toEqual(['alpha', 'beta', 'gamma', 'delta', 'zeta']);
    expect(r?.options[0].boost).toBe(1);
    expect(r?.options[3].boost).toBeUndefined();
  });

  it('needs two letters while typing, any position on Ctrl+Space', () => {
    expect(suggest('alpha a|')).toBeNull();
    expect(suggest('alpha |')).toBeNull();
    expect(suggest('alpha |', [], true)?.options.map((o) => o.label)).toEqual(['alpha']);
  });

  it('skips the whole word around the caret and one-letter words', () => {
    expect(suggest('x foo fo|obar')?.options.map((o) => o.label)).toEqual(['foo']);
  });

  it('keeps unicode letters and underscores together', () => {
    expect(bufferWords(['søk_ord 12 a-b $el'])).toEqual(['søk_ord', '$el']);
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

  it('reads the Python, Shell, CSS and Markdown markers', () => {
    expect(regionEnd(doc(['#region setup', 'x = 1', '#endregion']), 1)).toBe(3);
    expect(regionEnd(doc(['# region', 'x', '# endregion']), 1)).toBe(3);
    expect(regionEnd(doc(['/* #region */', 'a {}', '/* #endregion */']), 1)).toBe(3);
    expect(regionEnd(doc(['<!-- #region -->', 'text', '<!-- #endregion -->']), 1)).toBe(3);
  });

  it('leaves an unclosed region and region-like words alone', () => {
    expect(regionEnd(doc(['// #region', 'a']), 1)).toBeNull();
    expect(regionEnd(doc(['// #regions', '// #endregion']), 1)).toBeNull();
  });
});
