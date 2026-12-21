import { afterAll, describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';

const react = createRequire(import.meta.url)('react') as typeof import('react');
const { useSyncExternalStore } = react;
// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const realModules = { react: { ...(await import('react')) } };
afterAll(() => {
  for (const [name, mod] of Object.entries(realModules)) vi.mock(name, () => mod);
});
vi.mock('react', () => ({
  ...react,
  useSyncExternalStore: (subscribe: never, get: () => unknown) => useSyncExternalStore(subscribe, get, get),
}));

const { StepLine, TurnSteps } = await import('./Timeline');

const step = {
  kind: 'step',
  id: 't1',
  use: {
    kind: 'tool_use',
    id: 't1',
    name: 'Bash',
    input: { command: 'bun test src/login.test.ts', description: 'Run login tests' },
    summary: '',
    at: 1000,
  },
  result: { kind: 'tool_result', id: 'r1', toolUseId: 't1', text: '3 pass', isError: false, at: 3000 },
} as never;
const html = (startOpen: boolean) =>
  renderToStaticMarkup(<StepLine it={step} live={false} cwd="/repo" startOpen={startOpen} />);

describe('timeline step line', () => {
  it('shows the description on one line and the command only once opened', () => {
    expect(html(false)).toContain('Run login tests');
    expect(html(false)).not.toContain('login.test.ts');
    expect(html(false)).toContain('aria-expanded="false"');
    expect(html(true)).toContain('login.test.ts');
    expect(html(true)).toContain('3 pass');
  });

  it('marks the dot with its state', () => {
    expect(html(false)).toContain('tr-tl-dot done');
    expect(html(false)).toContain('aria-label="Done"');
  });
});

describe('timeline', () => {
  const work = { tools: 1, files: 0, agents: 0, failed: 0, ms: 2000, cost: 0, add: 0, del: 0 };
  const note = { kind: 'assistant', id: 'a1', text: 'Checking the tests.', streaming: false } as never;
  const fold = (id: string, live: boolean) =>
    renderToStaticMarkup(<TurnSteps id={id} hidden={[note, step]} work={work} live={live} />);

  it('stays open once the turn ends, with the text between tools on the rail', () => {
    for (const live of [true, false]) {
      const out = fold(`f${live}`, live);
      expect(out).toContain('class="tr-tl"');
      expect(out).toContain('tr-tl-dot note');
      expect(out.indexOf('Checking the tests.')).toBeLessThan(out.indexOf('Run login tests'));
    }
  });
});
