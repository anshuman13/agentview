import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  backfillQueue,
  changes,
  detailPage,
  noDataText,
  heatStep,
  instrumentNumbers,
  instrumentKey,
  marketsAsk,
  movers,
  portfolioShown,
  sectorRows,
  treemap,
  MACRO,
  PROXY_ETFS,
  REGIONS,
  regionDue,
  resolveWorld,
  rollBrent,
  SECTOR_ETFS,
  WORLD_COMPANIES,
  WORLD_INDEXES,
  WORLD_UNIVERSE,
  watchMoverRows,
  weeklyPoints,
  worldBatches,
  worldText,
  worldView,
  type WorldAsk,
} from './world';

const fx = JSON.parse(readFileSync(new URL('../fixtures/world.json', import.meta.url), 'utf8'));

describe('instrumentKey', () => {
  for (const c of fx.instrumentKey)
    it(c.name, () => expect(instrumentKey(...(c.args as [string, string, string, string]))).toBe(c.expected));
});

describe('world universe', () => {
  const keys = WORLD_UNIVERSE.map((e) => e.key);

  it('has one entry per key and conid', () => {
    expect(new Set(keys).size).toBe(keys.length);
    const conids = WORLD_UNIVERSE.flatMap((e) => (e.conid == null ? [] : [e.conid]));
    expect(new Set(conids).size).toBe(conids.length);
  });

  it('makes every key with instrumentKey', () => {
    for (const e of WORLD_UNIVERSE) expect(e.key).toBe(instrumentKey(e.symbol, e.exchange, e.secType, e.currency));
  });

  it('points every proxy at a proxy ETF', () => {
    const etfs = new Set(PROXY_ETFS.map((e) => e.key));
    for (const e of WORLD_INDEXES) if (e.proxy) expect(etfs.has(e.proxy)).toBe(true);
    for (const e of PROXY_ETFS) expect(WORLD_INDEXES.some((i) => i.proxy === e.key)).toBe(true);
  });

  it('gives an index without a contract a proxy', () => {
    for (const e of WORLD_INDEXES.filter((i) => i.kind === 'index' && i.conid == null)) expect(e.proxy).toBeTruthy();
  });

  it('lists the indexes by section', () => {
    const by = (s: string) => WORLD_INDEXES.filter((e) => e.section === s).map((e) => e.name);
    expect(by('US')).toEqual(['S&P 500', 'Nasdaq 100', 'Dow Jones', 'Russell 2000']);
    expect(by('Europe')).toEqual(['Stoxx 600', 'DAX', 'CAC 40', 'FTSE 100']);
    expect(by('Nordics')).toEqual(['OBX', 'OSEBX', 'OMXS30', 'OMXC25', 'OMXH25']);
    expect(by('Asia')).toEqual(['Nikkei 225', 'Hang Seng', 'CSI 300', 'KOSPI 200', 'Taiex', 'Nifty 50']);
    expect(by('Other')).toEqual(['Bovespa', 'MSCI World', 'MSCI ACWI']);
  });

  it('has 40 companies, each with shares and a source date', () => {
    expect(WORLD_COMPANIES).toHaveLength(40);
    for (const e of WORLD_COMPANIES) {
      expect(e.kind).toBe('stock');
      expect(e.shares).toBeGreaterThan(0);
      expect(e.sharesAsOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('quotes non-US stocks on SMART and indexes on their own exchange', () => {
    expect(WORLD_COMPANIES.find((e) => e.key === 'EQNR.OSE')?.quote).toBe('SMART');
    expect(WORLD_INDEXES.find((e) => e.key === 'N225.OSE.JPN')?.quote).toBe('OSE.JPN');
    expect(MACRO.find((e) => e.symbol === 'EUR.USD')?.quote).toBe('IDEALPRO');
  });

  it('has the macro strip and the 11 sector ETFs', () => {
    expect(MACRO.map((e) => e.name)).toEqual([
      'USD/NOK',
      'EUR/NOK',
      'EUR/USD',
      'US 10Y yield',
      'Brent',
      'Gold',
      'Bitcoin',
      'VIX',
    ]);
    expect(MACRO.find((e) => e.symbol === 'TNX')?.scale).toBe(0.1);
    expect(SECTOR_ETFS.map((e) => e.key)).toEqual([
      'XLK',
      'XLF',
      'XLV',
      'XLE',
      'XLI',
      'XLY',
      'XLP',
      'XLU',
      'XLB',
      'XLRE',
      'XLC',
    ]);
  });

  it('places every entry in a sync region with trading venues', () => {
    const ids = new Set(REGIONS.map((r) => r.id));
    for (const e of WORLD_UNIVERSE) expect(ids.has(e.region)).toBe(true);
    for (const r of REGIONS) expect(r.venues.length).toBeGreaterThan(0);
  });
});

describe('resolveWorld', () => {
  const byKey = new Map(WORLD_UNIVERSE.map((e) => [e.key, e]));
  for (const c of fx.resolveWorld)
    it(c.name, () => {
      const e = byKey.get(c.key);
      if (!e) throw new Error(`No universe entry ${c.key}`);
      expect(resolveWorld(c.rows, e, e.proxy ? byKey.get(e.proxy) : undefined)).toEqual(c.expected);
    });
});

describe('worldBatches', () => {
  for (const c of fx.worldBatches) it(c.name, () => expect(worldBatches(c.asks, c.kind)).toEqual(c.expected));

  const asks: WorldAsk[] = WORLD_UNIVERSE.map((e, i) => ({
    conid: e.conid ?? 1000 + i,
    secType: e.secType,
    quote: e.quote,
    period: 'ONE_MONTH',
  }));
  const histories = (q: { tool: string }[]) => q.filter((c) => c.tool === 'get_price_history').length;

  it('keeps every snapshot call within 100 data points and asks each entry once', () => {
    const calls = worldBatches(asks, 'quotes').flat();
    for (const c of calls)
      expect(
        (c.input.contract_id_exs as string[]).length * (c.input.market_data_names as string[]).length,
      ).toBeLessThanOrEqual(100);
    expect(calls.flatMap((c) => c.input.contract_id_exs as string[])).toHaveLength(asks.length);
  });

  it('keeps every query within 10 history calls or 4 backfills', () => {
    const topups = worldBatches(asks, 'topup');
    for (const q of topups) expect(histories(q)).toBeLessThanOrEqual(10);
    expect(topups.flat()).toHaveLength(asks.length);
    const backfills = worldBatches(asks, 'backfill');
    for (const q of backfills) expect(new Set(q.map((c) => c.input.contract_id)).size).toBeLessThanOrEqual(4);
    expect(backfills.flat()).toHaveLength(asks.length * 2);
  });
});

describe('regionDue', () => {
  const byId = new Map(REGIONS.map((r) => [r.id, r]));
  for (const c of fx.regionDue)
    it(c.name, () => {
      const region = byId.get(c.region);
      if (!region) throw new Error(`No region ${c.region}`);
      expect(regionDue(region, Date.parse(c.now), c.state)).toBe(c.expected);
    });
});

describe('backfillQueue', () => {
  for (const c of fx.backfillQueue)
    it(c.name, () => expect(backfillQueue(c.world, Date.parse(c.now))).toEqual(c.expected));
});

describe('rollBrent', () => {
  for (const c of fx.rollBrent) it(c.name, () => expect(rollBrent(c.contracts, c.today)).toEqual(c.expected));
});

describe('changes', () => {
  for (const c of fx.changes) it(c.name, () => expect(changes(c.bars, c.quote, c.today)).toEqual(c.expected));
});

describe('weeklyPoints', () => {
  for (const c of fx.weeklyPoints) it(c.name, () => expect(weeklyPoints(c.bars)).toEqual(c.expected));
});

describe('worldView', () => {
  const c = fx.worldView;
  const view = worldView(c.world, c.closes, Date.parse(c.now));
  const rows = [view.macro, ...view.regions, view.companies, view.sectors].flatMap((s) => s.rows);
  for (const r of c.rows) it(r.name, () => expect(rows.find((x) => x.key === r.key)).toMatchObject(r.expected));

  it('orders the index sections and carries as of, errors and the sizing note', () => {
    const s = c.sections;
    expect(view.regions.map((r) => r.name)).toEqual(s.regions);
    expect(view.macro.asOf).toBe(s.macroAsOf);
    expect(view.macro.error).toBe(s.macroError);
    expect(view.regions.find((r) => r.name === 'Asia')?.error).toBe(s.asiaError);
    expect(view.companies.error).toBe(s.companiesError);
    expect(view.companies.notSized).toBe(s.notSized);
    expect(view.companies.sharesAsOf).toBe(s.sharesAsOf);
    expect(view.companies.rows).toHaveLength(40);
  });
});

describe('heatStep', () => {
  for (const c of fx.heatStep) it(c.name, () => expect(heatStep(c.dayPct)).toBe(c.expected));
});

describe('movers', () => {
  for (const c of fx.movers)
    it(c.name, () => {
      const m = movers({ companies: { rows: c.companies } } as never, c.n, c.watchlist);
      expect({ gainers: m.gainers.map((r) => r.key), losers: m.losers.map((r) => r.key) }).toEqual(c.expected);
    });
});

describe('watchMoverRows', () => {
  for (const c of fx.watchMoverRows) it(c.name, () => expect(watchMoverRows(c.market)).toEqual(c.expected));
});

describe('sectorRows', () => {
  for (const c of fx.sectorRows)
    it(c.name, () => expect(sectorRows({ sectors: { rows: c.sectors } } as never, c.range)).toEqual(c.expected));
});

describe('treemap', () => {
  for (const c of fx.treemap) it(c.name, () => expect(treemap(c.tiles, c.width, c.height)).toEqual(c.expected));

  it('fills the box with areas in proportion to the values', () => {
    const rects = treemap(
      WORLD_COMPANIES.map((e, i) => ({ key: e.key, value: 40 - i + (e.shares ?? 0) / 1e9 })),
      800,
      500,
    );
    expect(rects).toHaveLength(40);
    expect(Math.abs(rects.reduce((a, r) => a + r.w * r.h, 0) - 400000)).toBeLessThan(400);
    for (const r of rects) {
      expect(r.x + r.w).toBeLessThanOrEqual(800.01);
      expect(r.y + r.h).toBeLessThanOrEqual(500.01);
    }
  });
});

describe('portfolioShown', () => {
  for (const c of fx.portfolioShown) it(c.name, () => expect(portfolioShown(c.pref)).toBe(c.expected));
});

describe('marketsAsk', () => {
  for (const c of fx.marketsAsk) it(c.name, () => expect(marketsAsk(c.view)).toBe(c.expected));
  it('has nothing personal', () => {
    for (const c of fx.marketsAsk) expect(c.expected).not.toMatch(/NOK|shares|My position|My trades/);
  });
});

describe('worldText', () => {
  for (const c of fx.worldText) it(c.name, () => expect(worldText(c.view)).toBe(c.expected));
  it('names unavailable entries and shows no personal numbers', () => {
    const text = fx.worldText[0].expected;
    expect(text).toContain('Dow Jones: No data from IB (IB has no contract)');
    expect(text).not.toMatch(/NOK|My position|My trades/);
  });
});

describe('universe', () => {
  it('matches the key, secType, kind, region and scale list Android keeps', () =>
    expect(WORLD_UNIVERSE.map((e) => [e.key, e.secType, e.kind, e.region, e.scale ?? 1])).toEqual(fx.universe));
});

describe('detailPage', () => {
  for (const c of fx.detailPage) it(c.name, () => expect(detailPage(c.key, c.watchlist)).toBe(c.expected));
});

describe('instrumentNumbers', () => {
  for (const c of fx.instrumentNumbers) it(c.name, () => expect(instrumentNumbers(c.input, c.now)).toEqual(c.expected));
});

describe('noDataText', () => {
  for (const c of fx.noDataText) it(c.name, () => expect(noDataText(c.status, c.reason)).toBe(c.expected));
});
