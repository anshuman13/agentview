import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { MARKET_TOOL_LISTS } from '../../../../../shared/finance/market.js';

type Opts = {
  model: string;
  allowedTools: string[];
  disallowedTools: string[];
  abortController: AbortController;
  canUseTool: (n: string, i: unknown) => Promise<{ behavior: string }>;
};
let options: Opts;
let status = 'connected';
let hang = false;
let prompted = false;
const P = 'mcp__claude_ai_Interactive_Brokers_IBKR__';

// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const real = {
  '@anthropic-ai/claude-agent-sdk': { ...(await import('@anthropic-ai/claude-agent-sdk')) },
  '../accounts.js': { ...(await import('../accounts.js')) },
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
        await Promise.race([prompt[Symbol.asyncIterator]().next(), aborted]);
        prompted = true;
        if (hang) await aborted;
        yield {
          type: 'assistant',
          message: {
            content: [
              { type: 'text', text: 'Looking' },
              { type: 'tool_use', id: 't1', name: `${P}get_price_history`, input: { conid: 1 } },
              { type: 'tool_use', id: 't2', name: `${P}search_contracts`, input: { symbol: 'X' } },
            ],
          },
        };
        yield {
          type: 'user',
          message: {
            content: [
              { type: 'tool_result', tool_use_id: 't2', content: '{"rows":[]}' },
              {
                type: 'tool_result',
                tool_use_id: 't1',
                content: [
                  { type: 'text', text: '{"time":' },
                  { type: 'text', text: '[1]}' },
                ],
              },
            ],
          },
        };
        yield { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't9', content: 'stray' }] } };
        yield { type: 'result', subtype: 'success', result: 'done' };
      },
    };
  },
}));
vi.mock('../accounts.js', () => ({ stopOnOverage: () => undefined }));

let ibq: typeof import('./ibQuery.js');
const tools = { model: 'haiku', allowed: [`${P}get_price_history`], disallowed: [] };
const fast = { total: 200, wait: 50, poll: 10 };

beforeAll(async () => {
  ibq = await import('./ibQuery.js');
});
beforeEach(() => {
  status = 'connected';
  hang = false;
  prompted = false;
});

describe('runIbQuery', () => {
  it('returns the answer and pairs each tool call with its result', async () => {
    const { result, calls } = await ibq.runIbQuery('go', tools, fast);
    expect(result).toBe('done');
    expect(options.model).toBe('haiku');
    expect(calls).toEqual([
      { name: `${P}search_contracts`, input: { symbol: 'X' }, result: '{"rows":[]}' },
      { name: `${P}get_price_history`, input: { conid: 1 }, result: '{"time":[1]}' },
    ]);
  });

  it('aborts when the connector never connects', async () => {
    status = 'needs-auth';
    expect(await ibq.runIbQuery('go', tools, fast).catch((e: Error) => e.message)).toBe('IB connector not connected');
    expect(prompted).toBe(false);
  });

  it('aborts a query that never answers', async () => {
    hang = true;
    expect(await ibq.runIbQuery('go', tools, fast).catch((e: Error) => e.message)).toBe('IB sync timed out');
    expect(prompted).toBe(true);
  });

  it('passes the market lists and denies every other IB tool', async () => {
    await ibq.runIbQuery('go', { model: 'haiku', ...MARKET_TOOL_LISTS }, fast);
    expect(options.allowedTools).toEqual(MARKET_TOOL_LISTS.allowed);
    expect(options.disallowedTools).toEqual(MARKET_TOOL_LISTS.disallowed);
    expect((await options.canUseTool(`${P}create_watchlist`, {})).behavior).toBe('deny');
    expect((await options.canUseTool(`${P}create_order_instruction`, {})).behavior).toBe('deny');
    expect((await options.canUseTool(`${P}get_option_data`, {})).behavior).toBe('allow');
  });
});
