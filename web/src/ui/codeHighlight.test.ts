import { describe, expect, it } from 'bun:test';
import { highlightLines, parserFor } from './codeHighlight';

describe('codeHighlight', () => {
  it('finds the parser from a fence tag or a path', async () => {
    expect(await parserFor('/a/b/Step.TSX')).not.toBeNull();
    expect(await parserFor('typescript')).not.toBeNull();
    expect(await parserFor('notes')).toBeNull();
  });

  it('splits highlighted code into lines that keep the text', async () => {
    const p = (await parserFor('ts'))!;
    const code = 'const a = 1;\n// note';
    const lines = highlightLines(code, p);
    expect(lines.map((l) => l.map((s) => s.text).join(''))).toEqual(code.split('\n'));
    expect(lines[0].find((s) => s.text === 'const')?.cls).toContain('tok-keyword');
    expect(lines[1][0].cls).toContain('tok-comment');
  });
});
