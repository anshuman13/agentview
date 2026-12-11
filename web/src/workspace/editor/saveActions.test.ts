import { describe, expect, it } from 'bun:test';
import { type SaveStep, savePipeline, saveSteps } from './saveActions';

const all = { organize: true, fixAll: true, format: true };

describe('save pipeline', () => {
  it('runs code actions, then format, then the write', () => {
    expect(saveSteps({ path: 'src/a.ts' }, all).map((s) => s.label)).toEqual(['Organize Imports', 'Fix all', 'Format']);
    expect(saveSteps({ path: 'README.md' }, all).map((s) => s.label)).toEqual(['Fix all', 'Format']);
    expect(saveSteps({ path: 'src/a.ts' }, { organize: false, fixAll: false, format: false })).toEqual([]);
  });

  it('passes each step the text of the one before and writes the last', async () => {
    const order: string[] = [];
    const step = (label: string): SaveStep => ({
      label,
      run: async (text) => {
        order.push(label);
        return `${text}+${label}`;
      },
    });
    let written = '';
    const ok = await savePipeline('x', [step('organize'), step('fix'), step('format')], async (text) => {
      order.push('write');
      written = text;
      return true;
    });
    expect(ok).toBe(true);
    expect(order).toEqual(['organize', 'fix', 'format', 'write']);
    expect(written).toBe('x+organize+fix+format');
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
