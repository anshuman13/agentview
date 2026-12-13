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

describe('timeline fold', () => {
  const work = { tools: 1, files: 0, agents: 0, failed: 0, ms: 2000, cost: 0, add: 0, del: 0 };
  const fold = (id: string, live: boolean) =>
    renderToStaticMarkup(<TurnSteps id={id} hidden={[step]} work={work} live={live} />);

  it('is open while the turn runs and folded to its summary once it ends', () => {
    expect(fold('f1', true)).toContain('class="tr-tl"');
    const ended = fold('f2', false);
    expect(ended).not.toContain('class="tr-tl"');
    expect(ended).toContain('1 tool');
  });
});
