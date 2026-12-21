import { each } from '../testEach';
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
  taxEstimate,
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
});

describe('merging', () => {
  each('mergeWatch', fx.mergeWatch, (c) => {
    const before = JSON.stringify(c.list);
    expect(mergeWatch(c.list, c.add)).toEqual(c.expected);
    expect(JSON.stringify(c.list)).toBe(before);
  });
  each('mergeBars', fx.mergeBars, (c) => expect(mergeBars(c.old, c.fresh)).toEqual(c.expected));
});

describe('parseToolCalls', () => {
  each('fx.parseToolCalls', fx.parseToolCalls, (c) =>
    expect(parseToolCalls(c.calls, c.conids, c.now ?? 0)).toEqual(c.expected),
  );
});

describe('options', () => {
  each('pickExpiry', fx.pickExpiry, (c) => expect(pickExpiry(c.expirations, c.today)?.date ?? null).toBe(c.expected));
  each('pickStrike', fx.pickStrike, (c) => expect(pickStrike(c.chain, c.last)?.strike ?? null).toBe(c.expected));
  each('earningsDue', fx.earningsDue, (c) => expect(earningsDue(c.entry, c.stored, c.now)).toBe(c.expected));
  each('quotesAsOf', fx.quotesAsOf, (c) => expect(quotesAsOf(c as never)).toEqual(c.expected));
  each('chartCloses', fx.chartCloses, (c) =>
    expect(chartCloses(c.rows, c.quote, { currency: c.currency })).toEqual(c.expected),
  );
  each('quoteSession', fx.quoteSession, (c) =>
    expect(quoteSession({ at: c.at }, { currency: c.currency })).toBe(c.expected),
  );
  each('ivNote', fx.ivNote, (c) =>
    expect(ivNote({ call: { iv: c.callIv }, put: { iv: c.putIv }, at: c.at }, c.market)).toBe(c.expected),
  );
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
  each('breakEven', fx.breakEven, (c) => expect(breakEven(c.kind, c.strike, c.bid, c.ask)).toBe(c.expected));
  each('historyPeriod', fx.historyPeriod, (c) => expect(historyPeriod(c.lastDay, c.today)).toBe(c.expected));
});

describe('market prompts', () => {
  const check = (text: string, c: { contains: string[]; excludes: string[] }) => {
    for (const s of c.contains) expect(text).toContain(s);
    for (const s of c.excludes) expect(text).not.toContain(s);
  };
  each('marketPrompt', fx.marketPrompt, (c) => check(marketPrompt(c.batch), c));
  each('searchPrompt', fx.searchPrompt, (c) => check(searchPrompt(c.q), c));
  each('optionsPrompt', fx.optionsPrompt, (c) => check(optionsPrompt(c.entry, c.last, c.today), c));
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
  each('priceSeries', fx.priceSeries, (c) => expect(priceSeries(c.bars, c.range, c.today)).toEqual(c.expected));
  each('tradeMarkers', fx.tradeMarkers, (c) =>
    expect(tradeMarkers(c.txns, c.symbol, c.range, c.today)).toEqual(c.expected),
  );
  each('keyNumbers', fx.keyNumbers, (c) =>
    expect(keyNumbers(c.symbol, c.quote, c.rows, c.options ?? null)).toEqual(c.expected),
  );
});

describe('watchlist', () => {
  each('watchRows', fx.watchRows, (c) => expect(watchRows(c.market, c.sort)).toEqual(c.expected));
  it('has a fixture case for every sort', () =>
    expect(fx.watchRows.map((c: { sort: string }) => c.sort).sort()).toEqual([...WATCH_SORTS].sort()));
  each('sparkline', fx.sparkline, (c) => expect(sparkline(c.bars, c.today)).toEqual(c.expected));
});

describe('portfolio series', () => {
  each('rebased', fx.rebased, (c) => expect(rebased(c.series, c.range, c.today)).toEqual(c.expected));
  each('portfolioLine', fx.portfolioLine, (c) =>
    expect(portfolioLine(c.snapshots, c.values, c.range, c.today)).toEqual(c.expected),
  );
  each('drawdown', fx.drawdown, (c) => expect(drawdown(c.series)).toEqual(c.expected));
  each('namedHoldings', fx.namedHoldings, (c) =>
    expect(
      namedHoldings({ accounts: [], holdings: c.holdings, txns: [], snapshots: [] }, c.watchlist).holdings,
    ).toEqual(c.expected),
  );
  each('gainBars', fx.gainBars, (c) => expect(gainBars(c.data)).toEqual(c.expected));
  each('sectorShares', fx.sectorShares, (c) => expect(sectorShares(c.data, c.market)).toEqual(c.expected));
  each('realisedGain', fx.realisedGain, (c) => expect(realisedGain(c.txns)).toEqual(c.expected));
  each('taxEstimate', fx.taxEstimate, (c) => expect(taxEstimate(c.rows)).toEqual(c.expected));
});

describe('market section', () => {
  each('vixTerm', fx.vixTerm, (c) => expect(vixTerm(c.gauges, c.history)).toEqual(c.expected));
  each('stockAsk', fx.stockAsk, (c) =>
    expect(stockAsk(c.entry, c.keyNumbers, c.txns, c.earnings, c.options, c.hidden)).toBe(c.expected),
  );
  it('a hidden stockAsk has no position, trade or NOK value', () => {
    for (const c of fx.stockAsk.filter((x: { hidden?: boolean }) => x.hidden))
      expect(c.expected).not.toMatch(/My position|My trades|I do not hold|NOK/);
  });
  each('stockText', fx.stockText, (c) =>
    expect(stockText(c.entry, c.keyNumbers, c.earnings, c.options)).toBe(c.expected),
  );
});

describe('finance tool text', () => {
  each('marketText', fx.marketText, (c) => expect(marketText(c.market, c.history)).toBe(c.expected));
  each('watchText', fx.watchText, (c) => expect(watchText(c.rows)).toBe(c.expected));
  each('historyText', fx.historyText, (c) => expect(historyText(c.symbol, c.bars, c.from, c.to)).toBe(c.expected));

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
