import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { IB_TOOL_PREFIX, IB_TOOLS } from './finance';
import {
  breakEven,
  EUREX_HOLIDAYS,
  HKEX_HOLIDAYS,
  ivNote,
  JPX_HOLIDAYS,
  OSLO_HOLIDAYS,
  quoteSession,
  quotesAsOf,
  chartCloses,
  NYSE_EARLY_CLOSES,
  NYSE_HOLIDAYS,
  contractFor,
  drawdown,
  emptyMarket,
  gainBars,
  portfolioLine,
  rebased,
  historyPeriod,
  keyNumbers,
  priceSeries,
  tradeMarkers,
  MARKET_TOOL_LISTS,
  marketPrompt,
  mergeBars,
  mergeWatch,
  MARKET_TOOLS,
  optionsPrompt,
  parseToolCalls,
  pickExpiry,
  pickStrike,
  earningsDue,
  hasEarnings,
  historyText,
  namedHoldings,
  marketText,
  MAX_HISTORY_ROWS,
  pickContract,
  realisedGain,
  watchText,
  stockAsk,
  stockText,
  vixTerm,
  searchPrompt,
  searchRows,
  sectorShares,
  sparkline,
  TAX_RATE,
  taxEstimate,
  VIX_SYMBOLS,
  WATCH_SEED,
  WATCH_SORTS,
  watchRows,
} from './market';

const fx = JSON.parse(readFileSync(new URL('../fixtures/market.json', import.meta.url), 'utf8'));

describe('market tools', () => {
  const { allowed, disallowed } = MARKET_TOOL_LISTS;
  const names = (list: string[]) => list.map((t) => t.slice(IB_TOOL_PREFIX.length)).sort();

  it('allows exactly the read-only market tools', () => {
    const wanted = [
      'search_contracts',
      'get_price_snapshot',
      'get_price_history',
      'get_option_parameters',
      'get_option_data',
      'get_earnings_insight',
      'search_earnings_insights',
      'search_futures',
      'get_company_themes',
      'get_company_connections',
      ...IB_TOOLS.filter((t) => /^get_(pa|account)_/.test(t)),
    ];
    expect(allowed.every((t) => t.startsWith(IB_TOOL_PREFIX))).toBe(true);
    expect(names(allowed)).toEqual([...wanted].sort());
    expect(names(allowed)).toEqual([...MARKET_TOOLS].sort());
  });

  it('allows no tool that creates or changes anything', () =>
    expect(MARKET_TOOLS.filter((t) => /^(create|delete|edit|update|set|run|preview|provide)_/.test(t))).toEqual([]));

  it('disallows every other recorded IB tool', () => {
    expect(disallowed.some((t) => allowed.includes(t))).toBe(false);
    expect([...names(allowed), ...names(disallowed)].sort()).toEqual([...IB_TOOLS].sort());
    for (const t of [
      'create_order_instruction',
      'create_alert',
      'get_watchlists',
      'edit_watchlist',
      'run_saved_screener',
      'provide_customer_feedback',
    ])
      expect(disallowed).toContain(IB_TOOL_PREFIX + t);
  });

  it('lists each IB tool once', () => expect(new Set(IB_TOOLS).size).toBe(IB_TOOLS.length));
});

describe('market constants', () => {
  it('seeds the watchlist with ten distinct symbols', () => {
    expect(WATCH_SEED).toEqual(['GOOGL', 'NVDA', 'MU', 'AMAT', 'ADBE', 'ECO', 'ASML', 'NVO', 'SPY', 'QQQ']);
    expect(new Set(WATCH_SEED).size).toBe(10);
  });
  it('orders the VIX gauges from the short end', () =>
    expect(VIX_SYMBOLS.map((v) => v.symbol)).toEqual(['VIX9D', 'VIX', 'VIX3M', 'VIX6M']));
  it('taxes at 22% times 1.72', () => expect(TAX_RATE).toBeCloseTo(0.3784, 6));
  it('starts empty and never synced', () =>
    expect(emptyMarket()).toEqual({
      watchlist: [],
      quotes: {},
      gauges: {},
      earnings: {},
      options: {},
      sync: { lastRun: 0 },
    }));
});

describe('merging', () => {
  for (const c of fx.mergeWatch)
    it(`mergeWatch: ${c.name}`, () => {
      const before = JSON.stringify(c.list);
      expect(mergeWatch(c.list, c.add)).toEqual(c.expected);
      expect(JSON.stringify(c.list)).toBe(before);
    });
  for (const c of fx.mergeBars) it(`mergeBars: ${c.name}`, () => expect(mergeBars(c.old, c.fresh)).toEqual(c.expected));
});

describe('parseToolCalls', () => {
  for (const c of fx.parseToolCalls)
    it(c.name, () => expect(parseToolCalls(c.calls, c.conids, c.now ?? 0)).toEqual(c.expected));
});

describe('options', () => {
  for (const c of fx.pickExpiry)
    it(`pickExpiry: ${c.name}`, () => expect(pickExpiry(c.expirations, c.today)?.date ?? null).toBe(c.expected));
  for (const c of fx.pickStrike)
    it(`pickStrike: ${c.name}`, () => expect(pickStrike(c.chain, c.last)?.strike ?? null).toBe(c.expected));
  for (const c of fx.earningsDue)
    it(`earningsDue: ${c.name}`, () => expect(earningsDue(c.entry, c.stored, c.now)).toBe(c.expected));
  for (const c of fx.quotesAsOf) it(`quotesAsOf: ${c.name}`, () => expect(quotesAsOf(c as never)).toEqual(c.expected));
  for (const c of fx.chartCloses)
    it(`chartCloses: ${c.name}`, () =>
      expect(chartCloses(c.rows, c.quote, { currency: c.currency })).toEqual(c.expected));
  for (const c of fx.quoteSession)
    it(`quoteSession: ${c.name}`, () => expect(quoteSession({ at: c.at }, { currency: c.currency })).toBe(c.expected));
  for (const c of fx.ivNote)
    it(`ivNote: ${c.name}`, () =>
      expect(ivNote({ call: { iv: c.callIv }, put: { iv: c.putIv }, at: c.at }, c.market)).toBe(c.expected));
  for (const [list, days] of [
    ['NYSE', NYSE_HOLIDAYS],
    ['Eurex', EUREX_HOLIDAYS],
    ['NYSE early close', NYSE_EARLY_CLOSES],
    ['Oslo', OSLO_HOLIDAYS],
    ['JPX', JPX_HOLIDAYS],
    ['HKEX', HKEX_HOLIDAYS],
  ] as const) {
    it(`${list} holidays reach more than 60 days past today`, () => {
      const last = Math.max(...[...days].map((d) => Number(d.slice(0, 4))));
      expect(Date.now() + 60 * 86_400_000).toBeLessThan(Date.UTC(last + 1, 0, 1));
    });
  }
  for (const c of fx.breakEven)
    it(`breakEven: ${c.name}`, () => expect(breakEven(c.kind, c.strike, c.bid, c.ask)).toBe(c.expected));
  for (const c of fx.historyPeriod)
    it(`historyPeriod: ${c.name}`, () => expect(historyPeriod(c.lastDay, c.today)).toBe(c.expected));
});

describe('market prompts', () => {
  const check = (text: string, c: { contains: string[]; excludes: string[] }) => {
    for (const s of c.contains) expect(text).toContain(s);
    for (const s of c.excludes) expect(text).not.toContain(s);
  };
  for (const c of fx.marketPrompt) it(`marketPrompt: ${c.name}`, () => check(marketPrompt(c.batch), c));
  for (const c of fx.searchPrompt) it(`searchPrompt: ${c.name}`, () => check(searchPrompt(c.q), c));
  for (const c of fx.optionsPrompt)
    it(`optionsPrompt: ${c.name}`, () => check(optionsPrompt(c.entry, c.last, c.today), c));
  it('skips earnings for ETFs and indexes', () => {
    const e = (symbol: string, name: string, secType = 'STK') => hasEarnings({ symbol, name, secType });
    expect([
      e('NVDA', 'NVIDIA CORP'),
      e('SPY', 'SS SPDR S&P 500 ETF TRUST-US'),
      e('QQQ', 'INVESCO QQQ TRUST SERIES 1'),
      e('XLK', 'TECH SELECT SECTOR SPDR ETF'),
      e('VIX', 'CBOE VOLATILITY INDEX', 'IND'),
    ]).toEqual([true, false, false, false, false]);
  });
  it('searchPrompt asks one search per symbol', () =>
    check(searchPrompt(['ECO', 'VIX6M']), { contains: ['{"query":"ECO"}', '{"query":"VIX6M"}'], excludes: [] }));
});

describe('stock page', () => {
  for (const c of fx.priceSeries)
    it(`priceSeries: ${c.name}`, () => expect(priceSeries(c.bars, c.range, c.today)).toEqual(c.expected));
  for (const c of fx.tradeMarkers)
    it(`tradeMarkers: ${c.name}`, () => expect(tradeMarkers(c.txns, c.symbol, c.range, c.today)).toEqual(c.expected));
  for (const c of fx.keyNumbers)
    it(`keyNumbers: ${c.name}`, () =>
      expect(keyNumbers(c.symbol, c.quote, c.rows, c.options ?? null)).toEqual(c.expected));
});

describe('watchlist', () => {
  for (const c of fx.watchRows)
    it(`watchRows: ${c.name}`, () => expect(watchRows(c.market, c.sort)).toEqual(c.expected));
  it('has a fixture case for every sort', () =>
    expect(fx.watchRows.map((c: { sort: string }) => c.sort).sort()).toEqual([...WATCH_SORTS].sort()));
  for (const c of fx.sparkline)
    it(`sparkline: ${c.name}`, () => expect(sparkline(c.bars, c.today)).toEqual(c.expected));
});

describe('portfolio series', () => {
  for (const c of fx.rebased)
    it(`rebased: ${c.name}`, () => expect(rebased(c.series, c.range, c.today)).toEqual(c.expected));
  for (const c of fx.portfolioLine)
    it(`portfolioLine: ${c.name}`, () =>
      expect(portfolioLine(c.snapshots, c.values, c.range, c.today)).toEqual(c.expected));
  for (const c of fx.drawdown) it(`drawdown: ${c.name}`, () => expect(drawdown(c.series)).toEqual(c.expected));
  for (const c of fx.namedHoldings)
    it(`namedHoldings: ${c.name}`, () =>
      expect(
        namedHoldings({ accounts: [], holdings: c.holdings, txns: [], snapshots: [] }, c.watchlist).holdings,
      ).toEqual(c.expected));
  for (const c of fx.gainBars) it(`gainBars: ${c.name}`, () => expect(gainBars(c.data)).toEqual(c.expected));
  for (const c of fx.sectorShares)
    it(`sectorShares: ${c.name}`, () => expect(sectorShares(c.data, c.market)).toEqual(c.expected));
  for (const c of fx.realisedGain)
    it(`realisedGain: ${c.name}`, () => expect(realisedGain(c.txns)).toEqual(c.expected));
  for (const c of fx.taxEstimate) it(`taxEstimate: ${c.name}`, () => expect(taxEstimate(c.rows)).toEqual(c.expected));
});

describe('market section', () => {
  for (const c of fx.vixTerm) it(`vixTerm: ${c.name}`, () => expect(vixTerm(c.gauges, c.history)).toEqual(c.expected));
  for (const c of fx.stockAsk)
    it(`stockAsk: ${c.name}`, () =>
      expect(stockAsk(c.entry, c.keyNumbers, c.txns, c.earnings, c.options, c.hidden)).toBe(c.expected));
  it('a hidden stockAsk has no position, trade or NOK value', () => {
    for (const c of fx.stockAsk.filter((x: { hidden?: boolean }) => x.hidden))
      expect(c.expected).not.toMatch(/My position|My trades|I do not hold|NOK/);
  });
  for (const c of fx.stockText)
    it(`stockText: ${c.name}`, () => expect(stockText(c.entry, c.keyNumbers, c.earnings, c.options)).toBe(c.expected));
});

describe('finance tool text', () => {
  for (const c of fx.marketText)
    it(`marketText: ${c.name}`, () => expect(marketText(c.market, c.history)).toBe(c.expected));
  for (const c of fx.watchText) it(`watchText: ${c.name}`, () => expect(watchText(c.rows)).toBe(c.expected));
  for (const c of fx.historyText)
    it(`historyText: ${c.name}`, () => expect(historyText(c.symbol, c.bars, c.from, c.to)).toBe(c.expected));

  it('historyText keeps the newest 600 closes', () => {
    const bars = Array.from({ length: 605 }, (_, i) => ({
      day: new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
      close: 100 + i,
    }));
    const lines = historyText('SPY', bars).split('\n');
    expect(lines.length).toBe(MAX_HISTORY_ROWS + 1);
    expect(lines[0]).toBe('SPY: newest 600 of 605 daily closes, 2025-01-06 to 2026-08-28:');
    expect(lines[1]).toBe('2025-01-06 105.00');
  });
});

describe('pickContract', () => {
  const ib = JSON.parse(readFileSync(new URL('../fixtures/ib-connector.json', import.meta.url), 'utf8'));
  const call = (key: string) => ({
    name: `${IB_TOOL_PREFIX}search_contracts`,
    input: ib[key].input,
    result: JSON.stringify(ib[key].result),
  });
  const rows = searchRows([call('search_contracts_ambiguous'), call('search_contracts_index')]);
  it('takes the US stock over a future and a foreign listing', () =>
    expect(pickContract(rows.ECO, 'ECO')).toEqual({
      conid: 670780648,
      exchange: 'NYSE',
      secType: 'STK',
      name: 'OKEANIS ECO TANKERS CORP',
    }));
  it('takes an index when there is no stock', () =>
    expect(pickContract(rows.VIX9D, 'VIX9D')).toMatchObject({ conid: 322592334, exchange: 'CBOE', secType: 'IND' }));
  it('answers null without an exact symbol', () => expect(pickContract(rows.ECO, 'ECOX')).toBeNull());
  const held = searchRows([call('search_contracts_holding')]).NVD;
  it("takes a holding's own listing by its contract id", () =>
    expect(contractFor(held, 'NVD', 13104788)).toEqual({
      conid: 13104788,
      exchange: 'IBIS',
      secType: 'STK',
      name: 'NVIDIA CORP',
    }));
  it("answers null when no row has the holding's contract id", () => expect(contractFor(held, 'NVD', 1)).toBeNull());
  it('picks by symbol without a contract id', () => expect(contractFor(held, 'NVD', null)?.conid).toBe(739052934));
});
