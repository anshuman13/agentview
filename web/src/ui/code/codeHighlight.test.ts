import { describe, expect, it } from 'bun:test';
import { parserFor } from './codeHighlight';

describe('codeHighlight', () => {
  it('finds the parser from a fence tag or a path', async () => {
    expect(await parserFor('/a/b/Step.TSX')).not.toBeNull();
    expect(await parserFor('typescript')).not.toBeNull();
    expect(await parserFor('notes')).toBeNull();
  });
});
