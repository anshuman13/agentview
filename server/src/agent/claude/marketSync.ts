import { runIbQuery, TIMING, type Timing } from './ibQuery.js';
import { financeData } from '../../integrations/finance.js';
import { addToWatchlist, marketData, readHistory, recordMarketError, saveIndexConids, saveParsed, syncHoldings } from '../../integrations/market.js';
import {
  contractEx, historyPeriod, MARKET_TOOL_LISTS, marketPrompt, parseToolCalls, pickContract, searchPrompt, searchRows, VIX_SYMBOLS,
  type HistoryAsk, type MarketBatch, type MarketData,
} from '../../../../shared/market.js';

// 6 quote fields per contract within IB's 100 data points per snapshot call; a few histories per query keep it under 2 minutes.
const SNAPSHOTS = 16;
const HISTORIES = 4;
const EARNINGS = 8;
const EARNINGS_EVERY = 7 * 86_400_000;
const MODEL = { model: 'haiku', ...MARKET_TOOL_LISTS };

type Contract = { symbol: string; conid: number; secType: string; exchange: string };

const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const chunk = <T>(list: T[], n: number, i: number) => list.slice(i * n, (i + 1) * n);

// Watchlist entries and VIX indexes without a contract id are looked up with search_contracts.
async function resolveContracts(m: MarketData, now: number, timing: Timing): Promise<MarketData> {
  const entries = m.watchlist.filter((e) => e.conid == null);
  const indexes = VIX_SYMBOLS.filter((v) => v.conid == null && m.indexConids?.[v.symbol] == null).map((v) => v.symbol);
  if (!entries.length && !indexes.length) return m;
  const rows = searchRows((await runIbQuery(searchPrompt([...entries.map((e) => e.symbol), ...indexes]), MODEL, timing)).calls);
  const found = entries.flatMap((e) => {
    const c = pickContract(rows[e.symbol.toUpperCase()] ?? [], e.symbol);
    return c ? [{ ...e, ...c, name: e.name || c.name }] : [];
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
    .filter((e) => e.conid != null && e.secType === 'STK' && !(now - (m.earnings[e.symbol]?.checkedAt ?? 0) < EARNINGS_EVERY))
    .map((e) => e.conid!);
  const n = Math.max(Math.ceil(snapshots.length / SNAPSHOTS), Math.ceil(histories.length / HISTORIES), Math.ceil(earnings.length / EARNINGS));
  return Array.from({ length: n }, (_, i) => ({ snapshots: chunk(snapshots, SNAPSHOTS, i), histories: chunk(histories, HISTORIES, i), earnings: chunk(earnings, EARNINGS, i) }));
}

// Quotes and gauges, history top-ups since the last stored close and earnings at most weekly, in queries that each fit
// in 2 minutes. A failed query keeps the old data, records the error and stops the run.
export async function syncMarket(now = Date.now(), timing: Timing = TIMING) {
  try {
    await syncHoldings((await financeData()).holdings, now);
    const m = await resolveContracts(await marketData(now) as MarketData, now, timing);
    const contracts: Contract[] = [
      ...m.watchlist.flatMap((e) => (e.conid == null ? [] : [{ symbol: e.symbol, conid: e.conid, secType: e.secType, exchange: e.exchange }])),
      ...VIX_SYMBOLS.flatMap((v) => {
        const conid = v.conid ?? m.indexConids?.[v.symbol];
        return conid == null ? [] : [{ symbol: v.symbol, conid, secType: 'IND', exchange: 'CBOE' }];
      }),
    ];
    const conids = Object.fromEntries(contracts.map((c) => [c.conid, c.symbol]));
    const lastDays = await Promise.all(contracts.map(async (c) => (await readHistory(c.symbol)).at(-1)?.day ?? null));
    for (const b of batches(m, contracts, lastDays, now)) {
      const { calls } = await runIbQuery(marketPrompt(b), MODEL, timing);
      await saveParsed(parseToolCalls(calls, conids, now), now);
    }
    return await marketData(now) as MarketData;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await recordMarketError(message, now);
    throw new Error(message);
  }
}
