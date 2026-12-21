import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../../testing.js';
import { WATCH_SEED } from '../../../../../shared/finance/market.js';

type Call = { name: string; input: Record<string, unknown>; result: string };
const prompts: string[] = [];
let fail = '';
const recaps: Record<number, string> = {};

const optionCalls = (conid: number): Call[] => [
  {
    name: 'mcp__claude_ai_Interactive_Brokers_IBKR__get_option_data',
    input: { expiration_id: `${conid}@SMART/OPT/SMART/20270219/NVDA/1`, min_strike: 90, max_strike: 110 },
    result: JSON.stringify({
      contracts: [
        { strike: '95', call_contract_id: 11, put_contract_id: 12 },
        { strike: '100', call_contract_id: 21, put_contract_id: 22 },
      ],
    }),
  },
  {
    name: 'mcp__claude_ai_Interactive_Brokers_IBKR__get_price_snapshot',
    input: {
      contract_id_exs: ['21@SMART', '22@SMART', `${conid}@SMART`],
      market_data_names: ['bid_ask', 'option_greeks', 'last'],
    },
    result: JSON.stringify({
      '21@SMART': { 'bid-ask': { bid: 5, ask: 6 }, 'option-greeks': { delta: 0.5, theta: -0.1 } },
      '22@SMART': { 'bid-ask': { bid: 4, ask: 5 }, 'option-greeks': { delta: -0.5, theta: -0.1 } },
      [`${conid}@SMART`]: { last: { price: 101, ts: 1_764_300_000 } },
    }),
  },
];

function answer(prompt: string): Call[] {
  if (prompt.includes('get_option_parameters'))
    return optionCalls(Number(/"underlying_contract_id":(\d+)/.exec(prompt)![1]));
  return prompt.split('\n').flatMap((line) => {
    const m = /^- (\w+) (\{.*\})$/.exec(line);
    if (!m) return [];
    const [, tool, raw] = m;
    const input = JSON.parse(raw);
    const name = `mcp__claude_ai_Interactive_Brokers_IBKR__${tool}`;
    let result: unknown = {};
    if (tool === 'search_contracts') {
      const q = input.query as string;
      const index = q === 'VIX6M';
      result = {
        results: [
          {
            underlying_contract_id: 1000 + WATCH_SEED.indexOf(q as never),
            exchange: index ? 'CBOE' : 'NASDAQ',
            symbol: q,
            description: `${q} INC`,
            country_code: 'US',
            sections: [{ security_type: index ? 'IND' : 'STK' }],
          },
        ],
      };
    } else if (tool === 'get_price_snapshot') {
      result = Object.fromEntries(
        (input.contract_id_exs as string[]).map((k) => [
          k,
          input.market_data_names[0] === 'last'
            ? { last: { price: 100, ts: 1_764_300_000 }, change: { change: 1, change_pct: 1 } }
            : { 'dividend-yield': { yield_pct: 2 } },
        ]),
      );
    } else if (tool === 'get_price_history') {
      result = { time: ['2026-11-26T21:00:00Z', '2026-11-27T21:00:00Z'], close: [99, 100] };
    } else if (tool === 'search_earnings_insights') {
      const id = (input.contract_ids as number[])[0];
      result = {
        insights: recaps[id] ? [{ contract_id: id, type: 'recap', reporting_date: recaps[id], title: 'Recap' }] : [],
      };
    } else if (tool === 'get_pa_allocation') {
      result = {
        allocations: {
          SECTOR: {
            long_positions: {
              items: [
                { name: 'Technology', weight: 0.7 },
                { name: 'Telecomm', weight: 0.3 },
              ],
            },
          },
        },
      };
    }
    return [{ name, input, result: JSON.stringify(result) }];
  });
}

// Bun keeps a module mock for every later test file, so the real module goes back after this one.
const realModule = { ...(await import('./ibQuery.js')) };
afterAll(() => vi.mock('./ibQuery.js', () => realModule));
vi.mock('./ibQuery.js', () => ({
  TIMING: { total: 1, wait: 1, poll: 1 },
  runIbQuery: async (prompt: string) => {
    prompts.push(prompt);
    if (fail) throw new Error(fail);
    return { result: 'done', calls: answer(prompt) };
  },
}));

let home: string;
let sync: typeof import('./marketSync.js');
let market: typeof import('../../../integrations/market.js');
const NOW = new Date(2026, 10, 28, 23).getTime();

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'market-sync-'));
  stubEnv('HOME', home);
  sync = await import('./marketSync.js');
  market = await import('../../../integrations/market.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(() => {
  fs.rmSync(path.join(home, '.agentview', 'finance'), { recursive: true, force: true });
  prompts.length = 0;
  fail = '';
  for (const k of Object.keys(recaps)) delete recaps[Number(k)];
});

describe('syncMarket', () => {
  it('resolves the seed, then saves quotes, gauges, 2-year histories and earnings', async () => {
    const m = await sync.syncMarket(NOW);
    expect(prompts[0]).toContain('search_contracts {"query":"ECO"}');
    expect(prompts[0]).toContain('search_contracts {"query":"VIX6M"}');
    expect(m.watchlist.find((e) => e.symbol === 'NVDA')).toMatchObject({
      conid: 1001,
      exchange: 'NASDAQ',
      name: 'NVDA INC',
    });
    expect(m.indexConids).toEqual({ VIX6M: 999 });
    expect(m.quotes.NVDA).toMatchObject({ last: 100, divYield: 2 });
    expect(Object.keys(m.gauges).sort()).toEqual(['VIX', 'VIX3M', 'VIX6M', 'VIX9D']);
    expect(Object.keys(m.earnings).sort()).toEqual(WATCH_SEED.filter((s) => s !== 'SPY' && s !== 'QQQ').sort());
    expect(prompts.join('\n').match(/search_earnings_insights \{"contract_ids":\[\d+\],"size":4\}/g)?.length).toBe(8);
    expect(m.sync.lastRun).toBe(NOW);
    expect(await market.readHistory('NVDA')).toEqual([
      { day: '2026-11-26', close: 99 },
      { day: '2026-11-27', close: 100 },
    ]);
    const runs = prompts.slice(1);
    expect(runs.length).toBe(4);
    expect(runs.join('\n').match(/"period":"TWO_YEARS"/g)?.length).toBe(14);
    expect(runs.join('\n')).toContain('"exchange":"CBOE"');
    expect(runs.join('\n').match(/get_pa_allocation \{"type":"SECTOR"\}/g)?.length).toBe(1);
    expect(m.sectors).toEqual({
      items: [
        { name: 'Technology', weight: 0.7 },
        { name: 'Telecomm', weight: 0.3 },
      ],
      at: NOW,
    });
    expect((await market.marketView(NOW)).sectors?.items.length).toBe(2);
  });

  it('asks again the next day for a stock whose recap is over 70 days old, not for a 65-day-old one', async () => {
    recaps[1001] = '2026-09-14';
    recaps[1002] = '2026-09-24';
    const first = await sync.syncMarket(NOW);
    expect(first.earnings.NVDA?.at).toBe('2026-09-14');
    expect(first.earnings[WATCH_SEED[2]]?.at).toBe('2026-09-24');
    prompts.length = 0;
    await sync.syncMarket(NOW + 86_400_000);
    expect(prompts.join('\n').match(/search_earnings_insights \{"contract_ids":\[(\d+)\]/g)).toEqual([
      'search_earnings_insights {"contract_ids":[1001]',
    ]);
  });

  it('does not ask again the next day for a 130-day-old recap whose report IB never posted', async () => {
    recaps[1001] = '2026-07-21';
    await sync.syncMarket(NOW);
    prompts.length = 0;
    await sync.syncMarket(NOW + 86_400_000);
    expect(prompts.join('\n')).not.toContain('search_earnings_insights');
  });
});

describe('backfill', () => {
  it('refuses a symbol that is not on the watchlist', async () => {
    await expect(sync.backfill('NOPE', NOW)).rejects.toThrow('NOPE is not on the watchlist');
  });
});
