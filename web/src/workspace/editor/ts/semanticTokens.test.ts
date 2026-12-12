import { describe, expect, it } from 'bun:test';
import { decodeSemantic } from './semanticTokens';

describe('decodeSemantic', () => {
  const types = ['class', 'parameter', 'variable'];
  const modifiers = ['declaration', 'static', 'readonly', 'defaultLibrary'];

  it('gives each token its type class and the shown modifiers, sorted by offset', () => {
    expect(decodeSemantic({ types, modifiers, data: [10, 3, 2, 0b101, 0, 5, 1, 0b10] }, 100)).toEqual([
      { from: 0, to: 5, cls: 'cm-sem-parameter' },
      { from: 10, to: 13, cls: 'cm-sem-variable cm-sem-declaration cm-sem-readonly' },
    ]);
  });

  it('drops unknown types and tokens past the document end', () => {
    expect(decodeSemantic({ types, modifiers, data: [0, 2, 9, 0, 8, 4, 0, 8, 20, 1, 0, 0] }, 10)).toEqual([
      { from: 8, to: 10, cls: 'cm-sem-class cm-sem-defaultLibrary' },
    ]);
  });
});
