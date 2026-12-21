import { describe, expect, it } from 'bun:test';
import { folderColor, kindOf } from './FileIcon';
import { GLYPHS } from './fileGlyphs';

describe('FileIcon kinds', () => {
  it('maps names to glyphs or codicons, with file as the fallback', () => {
    expect(kindOf('package.json').glyph).toBe('npm');
    expect(kindOf('src/App.tsx').glyph).toBe('tsx');
    expect(kindOf('resume.test.ts').glyph).toBe('test-ts');
    expect(kindOf('vite.config.ts').glyph).toBe('vite');
    expect(kindOf('README.md').icon).toBe('book');
    expect(kindOf('unknown.xyz').icon).toBe('file');
  });

  it('names only glyphs that exist', async () => {
    const { BY_EXT, BY_NAME } = await import('./FileIcon');
    const kinds = [...Object.values(BY_NAME), ...BY_EXT.map(([, k]) => k)];
    expect(kinds.filter((k) => k.glyph && !GLYPHS[k.glyph])).toEqual([]);
  });

  it('colours folders by name', () => {
    expect(folderColor('node_modules')).not.toBe(folderColor('src'));
    expect(folderColor('Docs')).toBe(folderColor('docs'));
  });
});
