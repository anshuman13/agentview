import os from 'node:os';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { jsonFile, readJson, writeJson } from '../../../shared/node/json.js';
import { BadRequest, NotFound } from '../../../shared/node/http.js';
import type { Holding } from '../../../shared/finance/finance.js';
import { ymd } from '../../../shared/util.js';
import { financeRemote, readMini } from './finance.js';
import {
  emptyMarket,
  mergeBars,
  mergeWatch,
  WATCH_SEED,
  type Bar,
  type MarketData,
  type ParsedCalls,
  type Quote,
  type WatchEntry,
} from '../../../shared/finance/market.js';

const DIR = path.join(os.homedir(), '.agentview', 'finance');
const HISTORY = path.join(DIR, 'history');
const store = jsonFile<MarketData | null>(path.join(DIR, 'market.json'), null);

export const HELD = 'Held in your portfolio';

const historyFile = (symbol: string) =>
  path.join(HISTORY, `${symbol.replace(/[^\w.-]/g, '_').replace(/^\./, '_')}.json`);

const entry = (symbol: string, day: string, e: Partial<WatchEntry> = {}): WatchEntry => ({
  symbol,
  name: '',
  conid: null,
  exchange: '',
  secType: 'STK',
  currency: 'USD',
  added: day,
  source: 'user',
  ...e,
});

const seed = (now: number): MarketData => ({ ...emptyMarket(), watchlist: WATCH_SEED.map((s) => entry(s, ymd(now))) });

// The first read writes the seed watchlist, so it is seeded once and a later empty list stays empty.
export const marketData = (now = Date.now()) => store.update((d) => d ?? seed(now));
const update = (fn: (d: MarketData) => MarketData, now = Date.now()) =>
  store.update((d) => fn(d ?? seed(now))) as Promise<MarketData>;

// Every current holding is on the list as "holding"; a symbol no longer held becomes a removable "user" entry.
export function syncHoldings(holdings: Holding[], now = Date.now()) {
  const held = new Set(holdings.map((h) => h.symbol));
  const add = holdings.map((h) =>
    entry(h.symbol, ymd(now), { name: h.name, conid: h.conid ?? null, currency: h.currency, source: 'holding' }),
  );
  return update((d) => {
    const list = d.watchlist.map((e) =>
      e.source === 'holding' && !held.has(e.symbol) ? { ...e, source: 'user' as const } : e,
    );
    return { ...d, watchlist: mergeWatch(list, add) };
  }, now);
}

// Adds entries (or fills their contract ids); a symbol already on the list keeps its fields.
export async function addToWatchlist(entries: WatchEntry[], now = Date.now()) {
  let added: string[] = [];
  await update((d) => {
    const have = new Set(d.watchlist.map((e) => e.symbol));
    added = entries.filter((e) => !have.has(e.symbol)).map((e) => e.symbol);
    return { ...d, watchlist: mergeWatch(d.watchlist, entries) };
  }, now);
  return { added };
}

// A symbol the user picked from the search results; it is backfilled when it is new.
export function addUserSymbol(body: Record<string, unknown>, now = Date.now()) {
  const symbol = typeof body.symbol === 'string' ? body.symbol.trim().toUpperCase() : '';
  if (!symbol) throw new BadRequest('symbol is required');
  const str = (k: string, d: string) => (typeof body[k] === 'string' && body[k] ? (body[k] as string) : d);
  const conid = typeof body.conid === 'number' ? body.conid : null;
  return addToWatchlist(
    [
      entry(symbol, ymd(now), {
        conid,
        name: str('name', ''),
        exchange: str('exchange', ''),
        secType: str('secType', 'STK'),
        currency: str('currency', 'USD'),
      }),
    ],
    now,
  );
}

// Removes a user entry with its numbers and closes; holdings are refused.
export async function removeFromWatchlist(symbol: string, now = Date.now()) {
  await update((m) => {
    const e = m.watchlist.find((x) => x.symbol === symbol);
    if (!e) throw new NotFound(`${symbol} is not on the watchlist`);
    if (e.source === 'holding') throw new BadRequest(HELD);
    const drop = <T>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== symbol));
    return {
      ...m,
      watchlist: m.watchlist.filter((x) => x.symbol !== symbol),
      quotes: drop(m.quotes),
      earnings: drop(m.earnings),
      options: drop(m.options),
    };
  }, now);
  await rm(historyFile(symbol), { force: true });
}

export const readHistory = (symbol: string) => readJson<Bar[]>(historyFile(symbol), []);

export async function saveBars(symbol: string, bars: Bar[]) {
  const merged = mergeBars(await readHistory(symbol), bars);
  await writeJson(historyFile(symbol), merged);
  return merged;
}

// Stores a query's parsed numbers and closes; a symbol the query did not answer keeps its old data. A run of the
// market sync also marks the sync time and clears its error; a backfill or options refresh does not.
// IB leaves a random few contracts empty in each dividend batch, so a missing yield keeps the last one.
const keepYields = (old: Record<string, Quote>, fresh: Record<string, Quote>) =>
  Object.fromEntries(
    Object.entries(fresh).map(([s, q]) => [s, { ...q, divYield: q.divYield ?? old[s]?.divYield ?? null }]),
  );

export async function saveParsed(p: ParsedCalls, now = Date.now(), run = true) {
  for (const [symbol, bars] of Object.entries(p.bars)) if (bars.length) await saveBars(symbol, bars);
  return update(
    (d) => ({
      ...d,
      quotes: { ...d.quotes, ...keepYields(d.quotes, p.quotes) },
      gauges: { ...d.gauges, ...p.gauges },
      earnings: { ...d.earnings, ...p.earnings },
      options: { ...d.options, ...p.options },
      ...(p.sectors ? { sectors: p.sectors } : {}),
      sync: run ? { lastRun: now } : d.sync,
    }),
    now,
  );
}

// Index contract ids found by search, such as VIX6M.
export const saveIndexConids = (found: Record<string, number>, now = Date.now()) =>
  update((d) => ({ ...d, indexConids: { ...d.indexConids, ...found } }), now);

// A failed query keeps the data and records the error and its time.
export const recordMarketError = (message: string, now = Date.now()) =>
  update((d) => ({ ...d, sync: { ...d.sync, lastError: { message, at: now } } }), now);

const SPARK_DAYS = 92;
const GAUGE_CLOSES = 30;

// The Finance page's market data: the store plus 3 months of closes per watchlist symbol and 30 closes per gauge.
export async function marketView(now = Date.now()) {
  const m = (await marketData(now)) as MarketData;
  const from = ymd(now - SPARK_DAYS * 86_400_000);
  const closes: Record<string, Bar[]> = {};
  for (const e of m.watchlist) closes[e.symbol] = (await readHistory(e.symbol)).filter((b) => b.day >= from);
  for (const s of Object.keys(m.gauges)) closes[s] = (await readHistory(s)).slice(-GAUGE_CLOSES);
  return { ...m, closes };
}

// One stock page: its entry, quote, all stored closes, earnings and cached options.
export async function stockView(symbol: string, now = Date.now()) {
  const m = (await marketData(now)) as MarketData;
  const e = m.watchlist.find((x) => x.symbol === symbol);
  if (!e) throw new NotFound(`${symbol} is not on the watchlist`);
  return {
    entry: e,
    quote: m.quotes[symbol] ?? null,
    bars: await readHistory(symbol),
    earnings: m.earnings[symbol] ?? null,
    options: m.options[symbol] ?? null,
  };
}

export type MarketView = Awaited<ReturnType<typeof marketView>>;
export type StockView = Awaited<ReturnType<typeof stockView>>;

// The agent tool's market reads: from the store on the mini, through the mini's market and stock routes on the laptop.
export const readMarket = (remote = financeRemote()): Promise<MarketView> =>
  remote ? readMini(remote, '/api/finance/market') : marketView();
export const readStock = (symbol: string, remote = financeRemote()): Promise<StockView> =>
  remote ? readMini(remote, `/api/finance/stock?symbol=${encodeURIComponent(symbol)}`) : stockView(symbol);
