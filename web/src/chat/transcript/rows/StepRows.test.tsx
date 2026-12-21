import { afterAll, describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';

const react = createRequire(import.meta.url)('react') as typeof import('react');
const { useSyncExternalStore } = react;
// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const realModules = {
  react: { ...(await import('react')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(realModules)) vi.mock(name, () => mod);
});
vi.mock('react', () => ({
  ...react,
  useSyncExternalStore: (subscribe: never, get: () => unknown) => useSyncExternalStore(subscribe, get, get),
}));

const { Step } = await import('./StepRows');
const { Detail } = await import('./StepDetail');

const use = { kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' }, at: 1 } as never;
const html = (text: string) =>
  renderToStaticMarkup(
    <Detail use={use} result={{ kind: 'tool_result', id: 't1', text, isError: false, at: 2 } as never} />,
  );

describe('tool output copy', () => {
  it('shows a copy button on output, none when there is no output', () => {
    expect(html('a.txt')).toContain('aria-label="Copy output"');
    expect(html('')).not.toContain('Copy output');
    expect(html('')).toContain('(no output)');
  });

  it('shows the first 3 and last 5 lines of long output around the rest', () => {
    const long = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n');
    const out = html(long);
    expect(out).toContain('<pre>line 1\nline 2\nline 3</pre>');
    expect(out).toContain('12 more lines');
    expect(out).toContain('<pre>line 16\nline 17\nline 18\nline 19\nline 20</pre>');
  });
});

describe('ship steps', () => {
  it('names a PR step and links the PR', () => {
    const pr = {
      kind: 'tool_use',
      id: 't2',
      name: 'Bash',
      input: { command: 'gh pr create --fill', description: 'Open the PR' },
      at: 1,
    } as never;
    const out = renderToStaticMarkup(
      <Step
        use={pr}
        result={
          {
            kind: 'tool_result',
            id: 'r2',
            toolUseId: 't2',
            text: 'https://github.com/o/r/pull/6',
            isError: false,
            at: 2,
          } as never
        }
        cwd=""
      />,
    );
    expect(out).toContain('Created </span><a class="tr-obj" href="https://github.com/o/r/pull/6"');
    expect(out).toContain('PR #6</a>');
  });
});

describe('bash command', () => {
  it('marks the command words and keeps the output plain', () => {
    const run = { kind: 'tool_use', id: 't3', name: 'Bash', input: { command: 'git log -n 3' }, at: 1 } as never;
    const out = renderToStaticMarkup(
      <Detail use={run} result={{ kind: 'tool_result', id: 't3', text: 'abc -n', isError: false, at: 2 } as never} />,
    );
    expect(out).toContain('<span class="sh-command">git</span>');
    expect(out).toContain('<span class="sh-flag">-n</span>');
    expect(out).toContain('<pre>abc -n</pre>');
  });
});
