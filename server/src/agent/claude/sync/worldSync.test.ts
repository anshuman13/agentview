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

// Answers every spelled-out call: a search finds the universe entry with that symbol (none for SXXP and USD.SAR, an FX
// pair as its base currency on IDEALPRO, COIL as the IPE underlying), search_futures the recorded Brent months, each
// snapshot key a price, each history two closes.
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
let world: typeof import('../../../integrations/world.js');
let market: typeof import('../../../integrations/market.js');
// Monday 30 Nov 2026, 17:00 UTC: 18:00 in Frankfurt, past the Europe sync time.
const NOW = Date.UTC(2026, 10, 30, 17);
const EUROPE = REGIONS.find((r) => r.id === 'europe')!;

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'world-sync-'));
  stubEnv('HOME', home);
  sync = await import('./worldSync.js');
  world = await import('../../../integrations/world.js');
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

  it('records the error and keeps the resolved entries when the query fails', async () => {
    await sync.resolveUniverse(NOW);
    fail = 'IB connector not connected';
    await world.saveResolved(
      { 'SXXP.STOXX': { status: 'unavailable', reason: 'IB has no contract' } },
      NOW - 8 * 86_400_000,
    );
    await expect(sync.resolveUniverse(NOW)).rejects.toThrow('IB connector not connected');
    const w = await world.worldData();
    expect(w.error).toEqual({ message: 'IB connector not connected', at: NOW });
    expect(w.resolved['SAP.IBIS']?.status).toBe('ok');
  });
});

describe('syncRegion', () => {
  it('saves quotes for the region, macro and FX, appends the missing days and marks the region synced', async () => {
    await sync.resolveUniverse(NOW);
    await market.saveBars('SAP.IBIS', [{ day: '2026-11-26', close: 98 }]);
    prompts.length = 0;
    const w = await sync.syncRegion(EUROPE, NOW);
    expect(w.quotes['SAP.IBIS']).toEqual({ last: 230.5, change: 2.5, priorClose: 228, at: 1_796_050_000_000 });
    expect(w.quotes['EXSA.IBIS']).toMatchObject({ last: 100, at: NOW });
    expect(w.quotes['USD.NOK.IDEALPRO']?.last).toBe(100);
    expect(w.quotes['USD.CHF.IDEALPRO']?.last).toBe(100);
    expect(w.quotes.AAPL).toBeUndefined();
    expect(await market.readHistory('SAP.IBIS')).toEqual([
      { day: '2026-11-26', close: 98 },
      { day: '2026-11-27', close: 99 },
      { day: '2026-11-30', close: 101 },
    ]);
    const histories = prompts.join('\n').match(/get_price_history .*/g) ?? [];
    expect(histories).toEqual([expect.stringContaining('"contract_id":14204')]);
    expect(histories[0]).toContain('"exchange":"SMART"');
    expect(histories[0]).toContain('"period":"ONE_WEEK"');
    expect(w.regions.europe).toEqual({ synced: '2026-11-30' });
  });

  it('keeps the old data and records the failed try on the region', async () => {
    await sync.resolveUniverse(NOW);
    await market.saveBars('SAP.IBIS', [{ day: '2026-11-26', close: 98 }]);
    await sync.syncRegion(EUROPE, NOW);
    fail = 'IB sync timed out';
    await expect(sync.syncRegion(EUROPE, NOW + 86_400_000)).rejects.toThrow('IB sync timed out');
    const w = await world.worldData();
    expect(w.quotes['SAP.IBIS']?.last).toBe(230.5);
    expect((await market.readHistory('SAP.IBIS')).length).toBe(3);
    expect(w.regions.europe).toMatchObject({
      synced: '2026-11-30',
      tryDay: '2026-12-01',
      tries: 1,
      error: 'IB sync timed out',
    });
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

describe('openInstrument', () => {
  const ROCHE = { symbol: 'ROG', conid: 1234, exchange: 'EBS', secType: 'STK', currency: 'CHF' };

  it('backfills on the first open and asks only the missing days on the next', async () => {
    expect(await sync.openInstrument(ROCHE, NOW)).toEqual({ key: 'ROG.EBS' });
    expect(histories().map((h) => /"period":"(\w+)"|"step":"ONE_WEEK"/.exec(h)?.[0])).toEqual([
      '"period":"TWO_YEARS"',
      '"step":"ONE_WEEK"',
    ]);
    expect(histories()[0]).toContain('"exchange":"SMART"');
    let w = await world.worldData();
    expect(w.historyFrom['ROG.EBS']).toBe('2026-11-27');
    expect(w.quotes['ROG.EBS']?.last).toBe(100);
    prompts.length = 0;
    await sync.openInstrument(ROCHE, NOW + 2 * 86_400_000);
    expect(histories()).toEqual([expect.stringContaining('"step":"ONE_DAY","period":"ONE_WEEK"')]);
    expect(await market.readHistory('ROG.EBS')).toEqual([
      { day: '2026-11-27', close: 99 },
      { day: '2026-11-30', close: 101 },
    ]);
    w = await world.worldData();
    expect(w.opened.map((o) => o.key)).toEqual(['ROG.EBS']);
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
