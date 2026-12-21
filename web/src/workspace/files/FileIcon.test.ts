import { describe, expect, it } from 'bun:test';
import { GLYPHS } from './fileGlyphs';

describe('FileIcon kinds', () => {
  it('names only glyphs that exist', async () => {
    const { BY_EXT, BY_NAME } = await import('./FileIcon');
    const kinds = [...Object.values(BY_NAME), ...BY_EXT.map(([, k]) => k)];
    expect(kinds.filter((k) => k.glyph && !GLYPHS[k.glyph])).toEqual([]);
  });
});
