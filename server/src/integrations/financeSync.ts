import { syncIb } from '../agent/claude/sync/ibSync.js';
import { backfill, refreshOptions, searchSymbols, syncMarket, syncQuotes } from '../agent/claude/sync/marketSync.js';
import { backfillTick, openInstrument, resolveUniverse, syncRegion } from '../agent/claude/sync/worldSync.js';
import { errText } from '../../../shared/util.js';
import type { Account, Holding } from '../../../shared/finance/finance.js';
import {
  eurexOpen,
  optionMarket,
  tradingDay,
  usEarlyClose,
  usMarketOpen,
  type MarketData,
  type OptionMarket,
  type WatchEntry,
} from '../../../shared/finance/market.js';
import { instrumentKey, REGIONS, regionDue, type Region, type WorldView } from '../../../shared/finance/world.js';
import { financeData, financeRemote, postMini, readMini } from './finance.js';
import { BadRequest } from '../../../shared/node/http.js';
import { addUserSymbol, marketData, readHistory } from './market.js';
import { snapshotNetWorth } from './personal.js';
import { addOpened, instrumentView, keyForConid, worldData, worldPayload } from './world.js';

export { refreshOptions, searchSymbols } from '../agent/claude/sync/marketSync.js';

const GAP_MS = 10 * 60_000;
const TICK_MS = 5 * 60_000;

let running: Promise<unknown> | null = null;
let lastStart = 0;
let lastDaily = '';
let lastMarket = '';
let lastQuotes = '';
const optionsTried = new Map<string, { day: string; count: number; last: number }>();
const OPTION_TRIES = 3;
const OPTION_RETRY_MS = 30 * 60_000;
export const syncing = () => running !== null;

const localDay = (ms: number) => new Date(ms).toDateString();

// The IB account sync; a good sync then stores today's net worth snapshot.
export const syncAccounts = async () => {
  await syncIb();
  await snapshotNetWorth().catch(logged('net worth snapshot'));
};

// Sync now: the account sync, then the market sync, even when the account sync failed (each records its own error).
export const syncAll = async () => {
  await syncAccounts().catch(() => undefined);
  await syncMarket();
};

// Starts a sync in the background; the page polls GET /api/finance while syncing is true. A failure is recorded on the account or the market data.
export function startSync(sync: () => Promise<unknown> = syncAll, now = Date.now()) {
  if (running) return { syncing: true, message: 'Already syncing' };
  if (now - lastStart < GAP_MS) return { syncing: false, message: 'Synced less than 10 minutes ago' };
  lastStart = now;
  running = sync()
    .catch(() => undefined)
    .finally(() => {
      running = null;
    });
  return { syncing: true, message: 'Syncing' };
}

// The daily sync is due from 07:00 local until a sync has run today, counted from a synced account or a recorded failure.
export function dailyDue(accounts: Account[], now: number) {
  const seven = new Date(now).setHours(7, 0, 0, 0);
  if (now < seven || lastDaily === localDay(now)) return false;
  return !accounts.some((a) => (a.source === 'IB sync' && a.updatedAt >= seven) || (a.lastError?.at ?? 0) >= seven);
}

// The market sync is due from 22:30 local (after the US close) on days New York or Frankfurt traded, until a market sync has run or failed since then.
export function marketDue(market: MarketData, now: number) {
  const start = new Date(now).setHours(22, 30, 0, 0);
  if (!tradingDay(new Date(now).setHours(12, 0, 0, 0)) || now < start || lastMarket === localDay(now)) return false;
  return market.sync.lastRun < start && (market.sync.lastError?.at ?? 0) < start;
}

// The quote-only refresh is due once a day on weekdays from 17:00 local while New York or Frankfurt is open (holidays and early closes counted).
export function quotesDue(now: number) {
  const day = new Date(now).getDay();
  if (day === 0 || day === 6 || now < new Date(now).setHours(17, 0, 0, 0) || lastQuotes === localDay(now)) return false;
  return usMarketOpen(now) || eurexOpen(now);
}

export async function dailyTick(sync: () => Promise<unknown> = syncAccounts, now = Date.now()) {
  if (!dailyDue((await financeData()).accounts, now)) return false;
  const started = startSync(sync, now).message === 'Syncing';
  if (started) lastDaily = localDay(now);
  return started;
}

export async function marketTick(sync: () => Promise<unknown> = syncMarket, now = Date.now()) {
  if (!marketDue((await marketData(now)) as MarketData, now)) return false;
  const started = startSync(sync, now).message === 'Syncing';
  if (started) lastMarket = localDay(now);
  return started;
}

// Skipped while another sync runs; it does not count as a sync for the 10-minute gap.
export function quoteTick(sync: () => Promise<unknown> = syncQuotes, now = Date.now()) {
  if (running || !quotesDue(now)) return false;
  lastQuotes = localDay(now);
  running = sync()
    .catch((err) => console.error('quote sync:', errText(err)))
    .finally(() => {
      running = null;
    });
  return true;
}

// Local hour on weekdays from which a held stock's options are refreshed, inside its option market's session, so IB fills IV.
// On NYSE half days (close 13:00 New York, 19:00 Oslo) the US refresh moves to 18:00.
const optionsHour = (m: OptionMarket, now: number) => (m === 'eurex' ? 16 : usEarlyClose(now) ? 18 : 21);

// Held stocks whose options are due while their market is open and today's snapshot has no IV: up to 3 tries a day, 30 minutes apart.
export function optionsDue(holdings: Holding[], market: MarketData, now: number): WatchEntry[] {
  const day = localDay(now);
  return market.watchlist.filter((e) => {
    if (e.secType !== 'STK' || !holdings.some((h) => (h.conid && h.conid === e.conid) || h.symbol === e.symbol))
      return false;
    const m = optionMarket(e);
    if (
      now < new Date(now).setHours(optionsHour(m, now), 0, 0, 0) ||
      !(m === 'eurex' ? eurexOpen(now) : usMarketOpen(now))
    )
      return false;
    const s = market.options[e.symbol];
    if (s && localDay(s.at) === day && (s.call.iv != null || s.put.iv != null)) return false;
    const t = optionsTried.get(e.symbol);
    return !t || t.day !== day || (t.count < OPTION_TRIES && now - t.last >= OPTION_RETRY_MS);
  });
}

export async function optionsTick(refresh: (symbol: string) => Promise<unknown> = refreshOptions, now = Date.now()) {
  if (running) return [];
  const due = optionsDue((await financeData()).holdings, (await marketData(now)) as MarketData, now);
  const day = localDay(now);
  for (const e of due) {
    const t = optionsTried.get(e.symbol);
    optionsTried.set(e.symbol, { day, count: t?.day === day ? t.count + 1 : 1, last: now });
  }
  for (const e of due) await refresh(e.symbol).catch((err) => console.error(`options ${e.symbol}:`, errText(err)));
  return due.map((e) => e.symbol);
}

const logged = (what: string) => (err: unknown) => console.error(`${what}:`, errText(err));

// One world job: resolve what the universe still needs, then sync the given regions, or with none backfill up to 3 queries.
async function worldJob(regions: readonly Region[], now: number) {
  await resolveUniverse(now).catch(logged('world resolve'));
  for (const r of regions) await syncRegion(r, now).catch(logged(`${r.id} sync`));
  if (!regions.length) await backfillTick(now).catch(logged('world backfill'));
}

// The world tick: does nothing while a query runs; otherwise syncs the regions that closed today and are not synced
// (failed ones retry twice, 30 minutes apart), or runs the background backfill. Returns the regions it started.
export async function worldTick(now = Date.now()) {
  if (running) return null;
  const w = await worldData();
  const due = REGIONS.filter((r) => regionDue(r, now, w.regions[r.id]));
  if (running) return null;
  running = worldJob(due, now).finally(() => {
    running = null;
  });
  return due.map((r) => r.id);
}

// Sync now on Markets: every region whose close has passed today, synced or not, behind the 10-minute guard.
export const syncMarkets = (now = Date.now()) =>
  startSync(
    () =>
      worldJob(
        REGIONS.filter((r) => regionDue(r, now)),
        now,
      ),
    now,
  );

// Only on the mini, where the finance data lives.
export function startFinanceSync() {
  if (financeRemote()) return;
  const tick = async () => {
    await dailyTick().catch((err) => console.error('finance sync:', errText(err)));
    if (await marketTick().catch(logged('market sync'))) await running;
    quoteTick();
    await optionsTick().catch(logged('options refresh'));
    await worldTick().catch(logged('world sync'));
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, TICK_MS).unref();
}

// Adds a symbol picked in the search sheet; a new one without stored closes (an opened stock has them) starts its
// 2-year backfill, which records its own failure.
export async function addSymbol(body: Record<string, unknown>) {
  const { added } = await addUserSymbol(body);
  for (const s of added)
    if (!(await readHistory(s)).length)
      void backfill(s).catch(() => {
        // backfill records its own failure.
      });
  return { added };
}

const US_EXCHANGES = new Set(['NYSE', 'NASDAQ', 'ARCA', 'AMEX', 'BATS', 'IEX', 'CBOE', 'PINK']);
const opening = new Set<string>();
export const loadingHistory = (key: string) => opening.has(key);

// Opens a search hit: registers it at once and quotes and backfills it in the background, so the page can show
// "Loading history". A hit without a currency is USD when it is listed in the US. With wait (the agent tool) a known
// conid answers its key at once and a new one is opened before the answer.
export async function openHit(body: Record<string, unknown>, wait = false) {
  const str = (k: string) => (typeof body[k] === 'string' ? (body[k] as string).trim() : '');
  const symbol = str('symbol').toUpperCase();
  const conid = Number(body.conid);
  const known = wait && Number.isInteger(conid) ? await keyForConid(conid) : null;
  if (known) return { key: known };
  if (!symbol || !Number.isInteger(conid) || conid <= 0) throw new BadRequest('symbol and conid are required');
  const exchange = str('exchange').toUpperCase();
  const secType = str('secType').toUpperCase() || 'STK';
  const currency =
    str('currency').toUpperCase() || (str('country') === 'US' || US_EXCHANGES.has(exchange) ? 'USD' : '');
  const key = instrumentKey(symbol, exchange, secType, currency);
  const quote = secType === 'STK' || secType === 'CMDTY' ? 'SMART' : exchange;
  await addOpened({ key, conid, secType, quote, name: str('name'), exchange, currency });
  if (wait) {
    await openInstrument({ symbol, conid, exchange, secType, currency });
    return { key };
  }
  if (!opening.has(key)) {
    opening.add(key);
    void openInstrument({ symbol, conid, exchange, secType, currency })
      .catch(logged(`open ${key}`))
      .finally(() => opening.delete(key));
  }
  return { key };
}

// The agent tool's Markets reads and opens: here on the mini, through the mini's routes on the laptop.
export const readWorld = (remote = financeRemote()): Promise<WorldView> =>
  remote ? readMini(remote, '/api/finance/world') : worldPayload();
export const readSearch = (q: string, remote = financeRemote()): ReturnType<typeof searchSymbols> =>
  remote ? readMini(remote, `/api/finance/search?q=${encodeURIComponent(q)}`) : searchSymbols(q);
export const readInstrument = (key: string, remote = financeRemote()): ReturnType<typeof instrumentView> =>
  remote ? readMini(remote, `/api/finance/instrument?key=${encodeURIComponent(key)}`) : instrumentView(key);
export const openNow = (body: Record<string, unknown>, remote = financeRemote()): Promise<{ key: string }> =>
  remote ? postMini(remote, '/api/finance/open?wait=1', body) : openHit(body, true);
