import { afterAll, beforeAll, describe, expect, it, vi } from 'bun:test';

type Opts = Record<string, unknown> & { abortController: AbortController };
const seen: Opts[] = [];
let result: Record<string, unknown> = {};

// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const real = {
  '@anthropic-ai/claude-agent-sdk': { ...(await import('@anthropic-ai/claude-agent-sdk')) },
  './accounts.js': { ...(await import('./accounts.js')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(real)) vi.mock(name, () => mod);
});
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ options }: { options: Opts }) => {
    seen.push(options);
    return (async function* () {
      yield { type: 'assistant', message: { id: 'm1', usage: { input_tokens: 3, output_tokens: 2 } } };
      yield { type: 'result', ...result };
    })();
  },
}));
vi.mock('./accounts.js', () => ({ configDir: () => undefined, stopOnOverage: () => undefined }));

let oneShot: typeof import('./oneShot.js').oneShot;
beforeAll(async () => {
  ({ oneShot } = await import('./oneShot.js'));
});

const base = { prompt: 'q', account: 'main' as const, model: 'haiku' };

describe('oneShot', () => {
  it('runs read-only with no tools and no schema', async () => {
    result = { subtype: 'success', result: 'answer' };
    const r = await oneShot({ ...base, tools: [] });
    const o = seen.at(-1);
    expect(o).toMatchObject({
      model: 'haiku',
      persistSession: false,
      settingSources: [],
      mcpServers: {},
      tools: [],
      allowedTools: [],
      permissionMode: 'dontAsk',
      thinking: { type: 'disabled' },
    });
    expect(o?.outputFormat).toBeUndefined();
    expect(r).toEqual({
      text: 'answer',
      structured: null,
      error: '',
      messages: [{ id: 'm1', usage: { input_tokens: 3, output_tokens: 2 } }],
    });
  });

  it('reports a refused login as an error, not as the answer', async () => {
    result = { subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' };
    const r = await oneShot({ ...base, tools: [] });
    expect(r).toMatchObject({ text: '', error: 'Not logged in · Please run /login' });
  });

  it('aborts the query when the signal fires', async () => {
    result = { subtype: 'success', result: '' };
    const c = new AbortController();
    c.abort();
    await oneShot({ ...base, tools: [], signal: c.signal });
    expect(seen.at(-1)?.abortController.signal.aborted).toBe(true);
  });
});
