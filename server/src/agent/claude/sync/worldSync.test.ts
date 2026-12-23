import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../../testing.js';
import { NO_PRICES, REGIONS, WORLD_UNIVERSE } from '../../../../../shared/finance/world.js';

type Call = { name: string; input: Record<string, unknown>; result: string };
const prompts: string[] = [];
let fail = '';
const noPrice = new Set<string>();
const NO_ROWS = new Set(['SXXP', 'USD.SAR']);

function answer(prompt: string): Call[] {
  return prompt.split('\n').flatMap((line) => {
    const m = /^- (\w+) (\{.*\})$/.exec(line);
    if (!m) return [];
    const [, tool, raw] = m;
    const input = JSON.parse(raw);
    let result: unknown = {};
    if (tool === 'search_contracts') {
      const q = input.query as string;
      const fx = /^([A-Z]{3})\.[A-Z]{3}$/.exec(q);
      const results = NO_ROWS.has(q)
        ? []
        : fx
          ? [
              {
                underlying_contract_id: 7000 + q.charCodeAt(4) * 100 + q.charCodeAt(5),
                exchange: 'IDEALPRO',
                symbol: fx[1],
                country_code: 'US',
                sections: [{ security_type: 'CASH' }],
              },
            ]
          : q === 'COIL'
            ? [
                {
                  underlying_contract_id: 30865593,
                  exchange: 'IPE',
                  symbol: 'COIL',
                  sections: [{ security_type: 'IND' }, { security_type: 'FUT' }],
                },
              ]
            : WORLD_UNIVERSE.filter((e) => e.symbol.replace(/ /g, '.') === q).map((e, i) => ({
                underlying_contract_id: 5000 + WORLD_UNIVERSE.indexOf(e) + i,
                exchange: e.exchange,
                symbol: q,
                country_code: e.country,
                sections: [{ security_type: e.secType }],
              }));
      result = { results };
    } else if (tool === 'search_futures') {
      result = {
        contracts: [
          {
            contract_id: 361002960,
            exchange: 'IPE',
            symbol: 'COILG7',
            last_trading_date: '20261230',
            contract_month: '202702',
          },
          {
            contract_id: 361002958,
            exchange: 'IPE',
            symbol: 'COILF7',
            last_trading_date: '20261130',
            contract_month: '202701',
          },
        ],
      };
    } else if (tool === 'get_price_snapshot') {
      result = Object.fromEntries(
        (input.contract_id_exs as string[]).map((k) => [
          k,
          noPrice.has(k)
            ? {}
            : k.startsWith('14204@')
              ? {
                  last: { price: 230.5, ts: 1_796_050_000 },
                  change: { change: 2.5, change_pct: 1.1 },
                  'prior-close': { priorClose: 228 },
                }
              : { last: { price: 100 } },
        ]),
      );
    } else if (tool === 'get_price_history') {
      result = { time: ['2026-11-27T08:00:00Z', '2026-11-30T08:00:00Z'], close: [99, 101] };
    }
    return [{ name: `mcp__claude_ai_Interactive_Brokers_IBKR__${tool}`, input, result: JSON.stringify(result) }];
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
let sync: typeof import('./worldSync.js');
let world: typeof import('../../../integrations/finance/world.js');
let market: typeof import('../../../integrations/finance/market.js');
// Monday 30 Nov 2026, 17:00 UTC: 18:00 in Frankfurt, past the Europe sync time.
const NOW = Date.UTC(2026, 10, 30, 17);
const EUROPE = REGIONS.find((r) => r.id === 'europe')!;

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'world-sync-'));
  stubEnv('HOME', home);
  sync = await import('./worldSync.js');
  world = await import('../../../integrations/finance/world.js');
  market = await import('../../../integrations/finance/market.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(() => {
  fs.rmSync(path.join(home, '.mekk', 'finance'), { recursive: true, force: true });
  prompts.length = 0;
  fail = '';
  noPrice.clear();
});

describe('resolveUniverse', () => {
  it('searches only entries without a contract id, falls back to the proxy, rolls Brent and finds the FX pairs', async () => {
    const w = await sync.resolveUniverse(NOW);
    const all = prompts.join('\n');
    expect(all).toContain('search_contracts {"query":"ACWI"}');
    expect(all).toContain('search_contracts {"query":"EXSA"}');
    expect(all).toContain('search_contracts {"query":"USD.JPY"}');
    expect(all).not.toContain('{"query":"SAP"}');
    expect(all).toContain('search_futures {"underlying_contract_id":30865593}');
    expect(prompts.every((p) => (p.match(/^- /gm)?.length ?? 0) <= 20)).toBe(true);
    expect(Object.keys(w.resolved).length).toBeGreaterThanOrEqual(WORLD_UNIVERSE.length);
    expect(w.resolved['SAP.IBIS']).toEqual({ status: 'ok', conid: 14204, exchange: 'IBIS' });
    expect(w.resolved['SXXP.STOXX']).toMatchObject({ status: 'ok', exchange: 'IBIS', via: 'EXSA.IBIS' });
    expect(w.resolved.ACWI).toMatchObject({ status: 'ok', exchange: 'NASDAQ' });
    expect(w.resolved['COIL.IPE']).toEqual({ status: 'ok', conid: 361002960, exchange: 'IPE' });
    expect(w.resolved['USD.JPY.IDEALPRO']).toMatchObject({ status: 'ok', exchange: 'IDEALPRO' });
    expect(w.resolved['USD.SAR.IDEALPRO']).toEqual({ status: 'unavailable', reason: 'IB has no contract' });
    prompts.length = 0;
    await sync.resolveUniverse(NOW + 1000);
    expect(prompts).toEqual([]);
    await sync.resolveUniverse(NOW + 86_400_000);
    expect(prompts.join('\n').match(/^- \w+ .*$/gm)).toEqual([
      '- search_contracts {"query":"COIL"}',
      '- search_futures {"underlying_contract_id":30865593}',
    ]);
  });
});

// Sunday 29 Nov 2026, noon UTC: no region is due, so the backfill may run.
const SUNDAY = Date.UTC(2026, 10, 29, 12);
const histories = () => prompts.join('\n').match(/get_price_history .*/g) ?? [];

describe('backfillTick', () => {
  it('runs at most 3 queries of 4 instruments, records historyFrom and adds no duplicate day', async () => {
    await sync.resolveUniverse(SUNDAY);
    await market.saveBars('AAPL', [{ day: '2026-11-27', close: 50 }]);
    prompts.length = 0;
    const w = await sync.backfillTick(SUNDAY);
    expect(prompts.length).toBe(3);
    expect(histories().length).toBe(24);
    expect(histories().filter((h) => h.includes('"period":"TWO_YEARS"')).length).toBe(12);
    expect(Object.keys(w.historyFrom).length).toBe(12);
    const done = Object.keys(w.historyFrom);
    for (const k of done)
      expect(await market.readHistory(k)).toEqual([
        { day: '2026-11-27', close: 99 },
        { day: '2026-11-30', close: 101 },
      ]);
    prompts.length = 0;
    const next = await sync.backfillTick(SUNDAY + 60_000);
    expect(prompts.length).toBe(3);
    expect(Object.keys(next.historyFrom).length).toBe(24);
    expect(
      histories().some((h) =>
        done.some((k) =>
          h.includes(
            `"contract_id":${w.resolved[k]?.status === 'ok' ? (w.resolved[k] as { conid: number }).conid : -1},`,
          ),
        ),
      ),
    ).toBe(false);
  });

  it('waits when a region sync is due within 15 minutes', async () => {
    await sync.resolveUniverse(NOW);
    prompts.length = 0;
    await sync.backfillTick(NOW);
    expect(prompts).toEqual([]);
  });
});

describe('empty syncs', () => {
  it('make a key without history unavailable after 3 syncs', async () => {
    await sync.resolveUniverse(NOW);
    noPrice.add('14204@SMART');
    for (let i = 0; i < 2; i++) await sync.syncRegion(EUROPE, NOW + i * 86_400_000);
    expect((await world.worldData()).resolved['SAP.IBIS']?.status).toBe('ok');
    const w = await sync.syncRegion(EUROPE, NOW + 2 * 86_400_000);
    expect(w.resolved['SAP.IBIS']).toEqual({ status: 'unavailable', reason: NO_PRICES });
  });
});
