import { describe, expect, it } from 'bun:test';
import { history, isolateHistory, undo } from '@codemirror/commands';
import { EditorState, type Transaction } from '@codemirror/state';
import { formatEdits } from './format';
import {
  finalNewline,
  fileSteps,
  type SaveStep,
  savePipeline,
  saveSteps,
  trimNewlines,
  trimWhitespace,
} from './saveActions';

const all = { organize: true, fixAll: true, format: true };

describe('save pipeline', () => {
  it('runs code actions, then format, then the write', () => {
    expect(saveSteps({ path: 'src/a.ts' }, all).map((s) => s.label)).toEqual(['Organize Imports', 'Fix all', 'Format']);
    expect(saveSteps({ path: 'README.md' }, all).map((s) => s.label)).toEqual(['Fix all', 'Format']);
    expect(saveSteps({ path: 'src/a.ts' }, { ...all, addImports: true })[0]?.label).toBe('Add Missing Imports');
    expect(saveSteps({ path: 'a.py' }, { ...all, addImports: true })[0]?.label).toBe('Organize Imports');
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

describe('file settings on save', () => {
  const on = { trimWhitespace: true, trimNewlines: true, finalNewline: true };
  const run = async (path: string, text: string, keep?: Set<number>) => {
    let out = text;
    for (const step of fileSteps(path, on, keep)) out = await step.run(out);
    return out;
  };

  it('trims trailing whitespace and final newlines, then ends with one newline', async () => {
    expect(await run('a.ts', 'a  \n\tb\t\n\n\n')).toBe('a\n\tb\n');
    expect(await run('a.ts', 'a \r\nb')).toBe('a\r\nb\r\n');
    expect(await run('a.ts', '')).toBe('');
    expect(trimNewlines('a')).toBe('a');
    expect(finalNewline('a\n')).toBe('a\n');
  });

  it('keeps trailing spaces in Markdown and on the kept lines', async () => {
    expect(await run('README.md', 'line  \nnext\n\n')).toBe('line  \nnext\n');
    expect(trimWhitespace('a \nb \nc ', new Set([2]))).toBe('a\nb \nc');
  });

  it('runs before Format on save and adds nothing when off', () => {
    const labels = saveSteps({ path: 'a.ts' }, { organize: false, fixAll: false, format: true, ...on }).map(
      (s) => s.label,
    );
    expect(labels).toEqual(['Trim Trailing Whitespace', 'Trim Final Newlines', 'Insert Final Newline', 'Format']);
    expect(fileSteps('a.ts', {})).toEqual([]);
  });

  it('lands in an EditorState as one undo step', async () => {
    const text = 'const a = 1;  \nconst b = 2;\n\n\n';
    let state = EditorState.create({ doc: text, extensions: history() });
    const out = await run('a.ts', text);
    state = state.update({ changes: formatEdits(text, out), annotations: isolateHistory.of('full') }).state;
    expect(state.doc.toString()).toBe('const a = 1;\nconst b = 2;\n');
    const view = { state, dispatch: (tr: Transaction) => (state = tr.state) };
    undo(view);
    expect(state.doc.toString()).toBe(text);
  });
});
