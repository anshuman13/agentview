import fs from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { IB_READ_TOOLS, IB_TOOL_PREFIX } from '../../../../../shared/finance/finance.js';

const fx = JSON.parse(fs.readFileSync(new URL('../../../../../shared/fixtures/finance.json', import.meta.url), 'utf8'));
const answer: string = fx.parseIbSync.find((c: { expected: unknown }) => c.expected).text;

type Opts = {
  allowedTools: string[];
  disallowedTools: string[];
  env: Record<string, string | undefined>;
  abortController: AbortController;
  canUseTool: (n: string, i: unknown) => Promise<{ behavior: string }>;
};
let options: Opts;
let status = 'connected';
let result: { subtype: string; result?: string } = { subtype: 'success', result: answer };

// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const real = {
  '@anthropic-ai/claude-agent-sdk': { ...(await import('@anthropic-ai/claude-agent-sdk')) },
  '../accounts.js': { ...(await import('../accounts.js')) },
  '../../../integrations/finance/finance.js': { ...(await import('../../../integrations/finance/finance.js')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(real)) vi.mock(name, () => mod);
});
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ prompt, options: o }: { prompt: AsyncIterable<unknown>; options: Opts }) => {
    options = o;
    return {
      mcpServerStatus: async () => [{ name: 'claude.ai Interactive Brokers (IBKR)', status }],
      async *[Symbol.asyncIterator]() {
        const aborted = new Promise((_, reject) =>
          o.abortController.signal.addEventListener('abort', () => reject(new Error('aborted'))),
        );
        const it = prompt[Symbol.asyncIterator]();
        await Promise.race([it.next(), aborted]);
        yield { type: 'result', ...result };
      },
    };
  },
}));
vi.mock('../accounts.js', () => ({ stopOnOverage: () => undefined }));
const saved: unknown[] = [];
const errors: { id: string; message: string }[] = [];
vi.mock('../../../integrations/finance/finance.js', () => ({
  financeData: async () => ({ accounts: [{ id: 'U1234567' }], holdings: [], txns: [], snapshots: [] }),
  saveImports: async (imps: unknown[]) => {
    saved.push(...imps);
    return { added: 1, holdings: 1, skipped: 0, message: 'ok' };
  },
  recordSyncError: async (id: string, message: string) => {
    errors.push({ id, message });
  },
}));

let ib: typeof import('./ibSync.js');
const fast = { total: 2_000, wait: 50, poll: 10 };

beforeAll(async () => {
  ib = await import('./ibSync.js');
});
beforeEach(() => {
  status = 'connected';
  result = { subtype: 'success', result: answer };
  saved.length = 0;
  errors.length = 0;
});

describe('syncIb', () => {
  it('allows only the read tools and disallows the rest of the IB server', async () => {
    await ib.syncIb(Date.now(), fast);
    expect(options.allowedTools.sort()).toEqual(IB_READ_TOOLS.map((t) => IB_TOOL_PREFIX + t).sort());
    expect(options.disallowedTools).toContain(`${IB_TOOL_PREFIX}create_order_instruction`);
    expect(options.disallowedTools).toContain(`${IB_TOOL_PREFIX}create_watchlist`);
    expect(
      options.disallowedTools.every((t) => t.startsWith(IB_TOOL_PREFIX) && !options.allowedTools.includes(t)),
    ).toBe(true);
    expect((await options.canUseTool(`${IB_TOOL_PREFIX}create_alert`, {})).behavior).toBe('deny');
    expect((await options.canUseTool(`${IB_TOOL_PREFIX}get_account_positions`, {})).behavior).toBe('allow');
    expect(options.env.CLAUDE_CONFIG_DIR).toBeUndefined();
  });
});
