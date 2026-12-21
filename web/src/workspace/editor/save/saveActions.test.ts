import { describe, expect, it } from 'bun:test';
import { fileSteps, type SaveStep, savePipeline, saveSteps, trimWhitespace } from './saveActions';

const all = { organize: true, fixAll: true, format: true };

describe('save pipeline', () => {
  it('runs code actions, then format, then the write', () => {
    expect(saveSteps({ path: 'src/a.ts' }, all).map((s) => s.label)).toEqual(['Organize Imports', 'Fix all', 'Format']);
    expect(saveSteps({ path: 'README.md' }, all).map((s) => s.label)).toEqual(['Fix all', 'Format']);
    expect(saveSteps({ path: 'src/a.ts' }, { ...all, addImports: true })[0]?.label).toBe('Add Missing Imports');
    expect(saveSteps({ path: 'a.py' }, { ...all, addImports: true })[0]?.label).toBe('Organize Imports');
    expect(saveSteps({ path: 'src/a.ts' }, { organize: false, fixAll: false, format: false })).toEqual([]);
  });

  it('skips a failed step, reports it and still saves', async () => {
    const reports: string[] = [];
    const steps: SaveStep[] = [
      { label: 'Fix all', run: async (t) => `${t}!` },
      {
        label: 'Format',
        run: async () => {
          throw new Error('syntax error');
        },
      },
    ];
    let written = '';
    await savePipeline(
      'x',
      steps,
      async (text) => {
        written = text;
        return true;
      },
      (msg) => reports.push(msg),
    );
    expect(written).toBe('x!');
    expect(reports).toEqual(['Format failed: syntax error']);
  });
});

describe('file settings on save', () => {
  const on = { trimWhitespace: true, trimNewlines: true, finalNewline: true };
  const run = async (path: string, text: string, keep?: Set<number>) => {
    let out = text;
    for (const step of fileSteps(path, on, keep)) out = await step.run(out);
    return out;
  };

  it('keeps trailing spaces in Markdown and on the kept lines', async () => {
    expect(await run('README.md', 'line  \nnext\n\n')).toBe('line  \nnext\n');
    expect(trimWhitespace('a \nb \nc ', new Set([2]))).toBe('a\nb \nc');
  });
});
