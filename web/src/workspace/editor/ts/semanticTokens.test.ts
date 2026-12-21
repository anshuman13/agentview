import { describe, expect, it } from 'bun:test';
import { decodeSemantic } from './semanticTokens';

describe('decodeSemantic', () => {
  const types = ['class', 'parameter', 'variable'];
  const modifiers = ['declaration', 'static', 'readonly', 'defaultLibrary'];

  it('drops unknown types and tokens past the document end', () => {
    expect(decodeSemantic({ types, modifiers, data: [0, 2, 9, 0, 8, 4, 0, 8, 20, 1, 0, 0] }, 10)).toEqual([
      { from: 8, to: 10, cls: 'cm-sem-class cm-sem-defaultLibrary' },
    ]);
  });
});
