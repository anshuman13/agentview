import { describe, expect, it } from 'bun:test';
import { highlightLines, langOf, parserFor } from './codeHighlight';

describe('codeHighlight', () => {
  it('takes the language from the file extension', () => {
    expect(langOf('/a/b/Step.TSX')).toBe('tsx');
    expect(langOf('Makefile')).toBe('');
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
