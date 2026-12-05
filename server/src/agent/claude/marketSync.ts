import { runIbQuery, TIMING, type Timing } from './ibQuery.js';
import { BadRequest, NotFound } from '../../json.js';
import { financeData } from '../../integrations/finance.js';
import { addToWatchlist, marketData, readHistory, recordMarketError, saveIndexConids, saveParsed, syncHoldings } from '../../integrations/market.js';
import {
  contractEx, contractFor, earningsDue, hasEarnings, historyPeriod, MARKET_TOOL_LISTS, marketPrompt, optionsPrompt, parseToolCalls, pickContract, quotePrompt, rowContract, searchPrompt,
  searchRows, VIX_SYMBOLS, type HistoryAsk, type MarketBatch, type MarketData, type WatchEntry,
} from '../../../../shared/market.js';
import { errText } from '../../../../shared/util.js';

// 6 quote fields per contract within IB's 100 data points per snapshot call; a few histories per query keep it under 2 minutes.
const SNAPSHOTS = 16;
const HISTORIES = 4;
const EARNINGS = 8;
const MODEL = { model: 'haiku', ...MARKET_TOOL_LISTS };

type Contract = { symbol: string; conid: number; secType: string; exchange: string };

const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const chunk = <T>(list: T[], n: number, i: number) => list.slice(i * n, (i + 1) * n);

// Watchlist entries without a contract id or exchange (holdings carry IB's raw position name) and VIX indexes without
// a contract id are looked up with search_contracts; a holding keeps its contract id.
async function resolveContracts(m: MarketData, now: number, timing: Timing): Promise<MarketData> {
  const entries = m.watchlist.filter((e) => e.conid == null || !e.exchange);
  const indexes = VIX_SYMBOLS.filter((v) => v.conid == null && m.indexConids?.[v.symbol] == null).map((v) => v.symbol);
  if (!entries.length && !indexes.length) return m;
  const rows = searchRows((await runIbQuery(searchPrompt([...entries.map((e) => e.symbol), ...indexes]), MODEL, timing)).calls);
  const found = entries.flatMap((e) => {
    const c = contractFor(rows[e.symbol.toUpperCase()] ?? [], e.symbol, e.conid);
    return c ? [{ ...e, ...c, name: e.conid == null ? e.name || c.name : c.name || e.name }] : [];
  });
  if (found.length) await addToWatchlist(found, now);
  const ids = Object.fromEntries(indexes.flatMap((s) => {
    const c = pickContract(rows[s] ?? [], s);
    return c ? [[s, c.conid]] : [];
  }));
  if (Object.keys(ids).length) await saveIndexConids(ids, now);
  return marketData(now) as Promise<MarketData>;
}

function batches(m: MarketData, contracts: Contract[], lastDays: (string | null)[], now: number): MarketBatch[] {
  const today = localDay(now);
  const snapshots = contracts.map((c) => contractEx(c.conid, c.secType, c.exchange));
  const histories: HistoryAsk[] = contracts.flatMap((c, i) => {
    const period = historyPeriod(lastDays[i], today);
    return period ? [{ conid: c.conid, secType: c.secType, exchange: c.exchange, period }] : [];
  });
  const earnings = m.watchlist
    .filter((e) => e.conid != null && earningsDue(e, m.earnings[e.symbol], now))
    .map((e) => e.conid!);
  const n = Math.max(Math.ceil(snapshots.length / SNAPSHOTS), Math.ceil(histories.length / HISTORIES), Math.ceil(earnings.length / EARNINGS));
  return Array.from({ length: Math.max(n, 1) }, (_, i) => ({
    snapshots: chunk(snapshots, SNAPSHOTS, i), histories: chunk(histories, HISTORIES, i), earnings: chunk(earnings, EARNINGS, i), sectors: i === 0,
  }));
}

const contractsOf = (m: MarketData): Contract[] => [
  ...m.watchlist.flatMap((e) => (e.conid == null ? [] : [{ symbol: e.symbol, conid: e.conid, secType: e.secType, exchange: e.exchange }])),
  ...VIX_SYMBOLS.flatMap((v) => {
    const conid = v.conid ?? m.indexConids?.[v.symbol];
    return conid == null ? [] : [{ symbol: v.symbol, conid, secType: 'IND', exchange: 'CBOE' }];
  }),
];

// Quotes and gauges, history top-ups since the last stored close, earnings weekly (every sync when a report is due) and the sector split once, in queries that each fit
// in 2 minutes. A failed query keeps the old data, records the error and stops the run.
export function syncMarket(now = Date.now(), timing: Timing = TIMING) {
  return recorded(now, async () => {
    await syncHoldings((await financeData()).holdings, now);
    const m = await resolveContracts(await marketData(now) as MarketData, now, timing);
    const contracts = contractsOf(m);
    const conids = Object.fromEntries(contracts.map((c) => [c.conid, c.symbol]));
    const lastDays = await Promise.all(contracts.map(async (c) => (await readHistory(c.symbol)).at(-1)?.day ?? null));
    for (const b of batches(m, contracts, lastDays, now)) {
      const { calls } = await runIbQuery(marketPrompt(b), MODEL, timing);
      await saveParsed(parseToolCalls(calls, conids, now), now);
    }
    return await marketData(now) as MarketData;
  });
}

// Quotes and gauges only, one snapshot call per batch, for a refresh during the trading day; history, earnings, options and sectors stay.
export function syncQuotes(now = Date.now(), timing: Timing = TIMING) {
  return recorded(now, async () => {
    const contracts = contractsOf(await marketData(now) as MarketData);
    const conids = Object.fromEntries(contracts.map((c) => [c.conid, c.symbol]));
    const snapshots = contracts.map((c) => contractEx(c.conid, c.secType, c.exchange));
    for (let i = 0; i < snapshots.length; i += SNAPSHOTS) {
      const { calls } = await runIbQuery(quotePrompt(snapshots.slice(i, i + SNAPSHOTS)), MODEL, timing);
      const { quotes, gauges } = parseToolCalls(calls, conids, now);
      await saveParsed({ quotes, gauges, bars: {}, earnings: {}, options: {} }, now, false);
    }
    return await marketData(now) as MarketData;
  });
}

async function recorded<T>(now: number, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const message = errText(e);
    await recordMarketError(message, now);
    throw e instanceof Error ? e : new Error(message);
  }
}

async function watched(symbol: string, now: number, timing: Timing) {
  let m = await marketData(now) as MarketData;
  if (m.watchlist.find((x) => x.symbol === symbol)?.conid == null) m = await resolveContracts(m, now, timing);
  const e = m.watchlist.find((x) => x.symbol === symbol);
  if (!e) throw new NotFound(`${symbol} is not on the watchlist`);
  if (e.conid == null) throw new BadRequest(`No IB contract found for ${symbol}`);
  return { m, e: e as WatchEntry & { conid: number } };
}

// One symbol right after it is added: its quote, 2 years of closes (or the days missing) and its earnings.
export function backfill(symbol: string, now = Date.now(), timing: Timing = TIMING) {
  return recorded(now, async () => {
    const { e } = await watched(symbol, now, timing);
    const period = historyPeriod((await readHistory(symbol)).at(-1)?.day ?? null, localDay(now));
    const batch: MarketBatch = {
      snapshots: [contractEx(e.conid, e.secType, e.exchange)],
      histories: period ? [{ conid: e.conid, secType: e.secType, exchange: e.exchange, period }] : [],
      earnings: hasEarnings(e) ? [e.conid] : [],
    };
    const { calls } = await runIbQuery(marketPrompt(batch), MODEL, timing);
    return saveParsed(parseToolCalls(calls, { [e.conid]: symbol }, now), now, false);
  });
}

// Contracts matching a search box query, for adding to the watchlist.
export async function searchSymbols(q: string, timing: Timing = TIMING) {
  if (!q.trim()) return [];
  const rows = searchRows((await runIbQuery(searchPrompt(q), MODEL, timing)).calls)[q.trim().toUpperCase()] ?? [];
  return rows.filter((r) => typeof r.underlying_contract_id === 'number' && r.symbol).map(rowContract);
}

// The ATM options snapshot for one symbol, cached in the store; null when IB has no options for it.
export async function refreshOptions(symbol: string, now = Date.now(), timing: Timing = TIMING) {
  const { m, e } = await watched(symbol, now, timing);
  const { calls } = await runIbQuery(optionsPrompt(e, m.quotes[symbol]?.last ?? null, localDay(now)), MODEL, timing);
  const parsed = parseToolCalls(calls, { [e.conid]: symbol }, now);
  const saved = await saveParsed({ ...parsed, quotes: {}, gauges: {}, bars: {}, earnings: {} }, now, false);
  return saved.options[symbol] ?? null;
}
