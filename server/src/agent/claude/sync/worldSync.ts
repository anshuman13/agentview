import { runIbQuery, TIMING, type IbCall, type Timing } from './ibQuery.js';
import { readHistory } from '../../../integrations/market.js';
import {
  addOpened,
  recordWorldError,
  regionFailed,
  regionSynced,
  saveBackfill,
  saveQuotes,
  saveResolved,
  saveWorldBars,
  toResolve,
  worldData,
  type WorldFile,
} from '../../../integrations/world.js';
import {
  historyPeriod,
  MARKET_TOOL_LISTS,
  parseToolCalls,
  searchRows,
  zoneTime,
} from '../../../../../shared/finance/market.js';
import { errText } from '../../../../../shared/util.js';
import {
  backfillQueue,
  fxKey,
  instrumentKey,
  MACRO,
  PROXY_ETFS,
  resolveWorld,
  rollBrent,
  WORLD_COMPANIES,
  WORLD_UNIVERSE,
  worldBatches,
  type FutureRow,
  type QueueItem,
  type Region,
  type Resolved,
  type WorldEntry,
  type WorldQuote,
} from '../../../../../shared/finance/world.js';

const MODEL = { model: 'haiku', ...MARKET_TOOL_LISTS };
// The connector allows 30 calls a minute, so a search query stays well under it.
const SEARCHES = 20;
const RERESOLVE = 7 * 86_400_000;
const PROXIES = new Map(PROXY_ETFS.map((e) => [e.key, e]));
// biome-ignore lint/style/noNonNullAssertion: MACRO is a constant list with one future, Brent
const BRENT = MACRO.find((e) => e.secType === 'FUT')!;
// Brent's front month is looked up again daily, so it rolls to the next contract on its roll day.
const BRENT_CHECK = 20 * 3_600_000;

type Call = { tool: string; input: Record<string, unknown> };
// biome-ignore lint/suspicious/noExplicitAny: IB tool results; every field read is checked with num() or typeof before it is kept
type Obj = Record<string, any>;
type Ask = { key: string; conid: number; secType: string; quote: string; period?: string | null };

const READ_ONLY =
  'Use the Interactive Brokers tools. Only read; never place, draft or change an order, alert or watchlist.';
const DONE = 'Make no other calls. When the calls are done, answer with the single word done.';

// One world query: the server reads the tool results, so the reply is only "done".
export const worldPrompt = (calls: Call[]) =>
  [
    READ_ONLY,
    'Make exactly these calls with exactly these inputs, several at once where you can:',
    ...calls.map((c) => `- ${c.tool} ${JSON.stringify(c.input)}`),
    DONE,
  ].join('\n');

const run = async (calls: Call[], timing: Timing) => (await runIbQuery(worldPrompt(calls), MODEL, timing)).calls;
const chunk = <T>(xs: T[], n: number): T[][] =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const searchQuery = (symbol: string) => symbol.replace(/ /g, '.');

// The FX pairs against USD that size the biggest companies; IB quotes EUR and GBP as XXX.USD, the rest as USD.XXX.
const CAP_FX = [...new Set(WORLD_COMPANIES.map((e) => e.currency).filter((c) => c !== 'USD'))]
  .map((c) => (c === 'EUR' || c === 'GBP' ? [c, 'USD'] : ['USD', c]))
  .map(([base, quote]) => ({ key: fxKey(base, quote), pair: `${base}.${quote}`, base }))
  .filter((p) => !WORLD_UNIVERSE.some((e) => e.key === p.key));

const fxRow = (rows: Obj[], base: string) =>
  rows.find(
    (r) =>
      r.symbol === base &&
      r.exchange === 'IDEALPRO' &&
      typeof r.underlying_contract_id === 'number' &&
      (r.sections ?? []).some((s: Obj) => s.security_type === 'CASH'),
  );

function futureRows(calls: IbCall[]): FutureRow[] {
  for (const c of calls) {
    if (c.error || !c.name.endsWith('search_futures')) continue;
    try {
      const res = JSON.parse(c.result);
      if (Array.isArray(res?.contracts)) return res.contracts;
    } catch {
      /* not JSON */
    }
  }
  return [];
}

// Brent is stored under its fixed COIL.IPE key whatever contract is current: the IPE underlying from the search, then
// the front month from search_futures, rolled 5 trading days before expiry.
async function resolveBrent(rows: Obj[], today: string, timing: Timing): Promise<Resolved> {
  const under = rows.find(
    (r) => r.symbol === BRENT.symbol && r.exchange === BRENT.exchange && typeof r.underlying_contract_id === 'number',
  );
  if (!under) return { status: 'unavailable', reason: 'IB has no contract' };
  const front = rollBrent(
    futureRows(
      await run([{ tool: 'search_futures', input: { underlying_contract_id: under.underlying_contract_id } }], timing),
    ),
    today,
  );
  return front
    ? { status: 'ok', conid: front.conid, exchange: front.exchange }
    : { status: 'unavailable', reason: 'IB has no contract' };
}

// Resolves the universe entries the store asks for (and the FX pairs for market cap): a known contract id needs no
// search, the rest are searched together with their proxy ETF and matched with resolveWorld. A failure records the
// error and keeps what was resolved before.
export async function resolveUniverse(now = Date.now(), timing: Timing = TIMING) {
  try {
    const w = await worldData();
    const todo = await toResolve(now);
    const rolls = !todo.includes(BRENT) && now - (w.resolvedAt[BRENT.key] ?? 0) >= BRENT_CHECK;
    const entries = rolls ? [...todo, BRENT] : todo;
    const fx = CAP_FX.filter((p) => {
      const r = w.resolved[p.key];
      return !r || (r.status === 'unavailable' && now - (w.resolvedAt[p.key] ?? 0) >= RERESOLVE);
    });
    const proxyOf = (e: WorldEntry) => (e.proxy ? PROXIES.get(e.proxy) : undefined);
    const searched = entries.filter((e) => e.conid == null);
    const queries = [
      ...new Set([
        ...searched
          .flatMap((e) => {
            const p = proxyOf(e);
            return [e.symbol, ...(p && p.conid == null ? [p.symbol] : [])];
          })
          .map(searchQuery),
        ...fx.map((p) => p.pair),
      ]),
    ];
    const rows: Record<string, Obj[]> = {};
    for (const q of chunk(queries, SEARCHES))
      Object.assign(
        rows,
        searchRows(
          await run(
            q.map((query) => ({ tool: 'search_contracts', input: { query } })),
            timing,
          ),
        ),
      );
    const rowsOf = (symbol: string) => rows[searchQuery(symbol).toUpperCase()] ?? [];
    const found: Record<string, Resolved> = {};
    for (const e of entries) {
      if (e.key === BRENT.key) {
        found[e.key] = await resolveBrent(rowsOf(e.symbol), zoneTime(now, 'America/New_York').day, timing);
        continue;
      }
      const p = proxyOf(e);
      found[e.key] = resolveWorld([...rowsOf(e.symbol), ...(p ? rowsOf(p.symbol) : [])], e, p);
    }
    for (const p of fx) {
      const r = fxRow(rows[p.pair] ?? [], p.base);
      found[p.key] = r
        ? { status: 'ok', conid: r.underlying_contract_id, exchange: 'IDEALPRO' }
        : { status: 'unavailable', reason: 'IB has no contract' };
    }
    if (Object.keys(found).length) await saveResolved(found, now);
    return await worldData();
  } catch (e) {
    await recordWorldError(errText(e), now);
    throw e;
  }
}

// What a sync asks for a universe entry: its own contract, or its proxy ETF's under the ETF's key (the view reads it there).
function askFor(e: WorldEntry, w: WorldFile): Ask | null {
  const r =
    w.resolved[e.key] ??
    (e.conid != null ? ({ status: 'ok', conid: e.conid, exchange: e.exchange } as Resolved) : undefined);
  if (r?.status !== 'ok') return null;
  const p = r.via ? PROXIES.get(r.via) : undefined;
  return p
    ? { key: p.key, conid: r.conid, secType: p.secType, quote: p.quote }
    : { key: e.key, conid: r.conid, secType: e.secType, quote: e.quote };
}

const dedupe = (asks: (Ask | null)[]) => [
  ...new Map(asks.filter((a): a is Ask => !!a).map((a) => [a.key, a])).values(),
];

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// One snapshot as a quote; null without a last price.
function snapshotQuote(s: Obj, now: number): WorldQuote | null {
  const last = num(s?.last?.price);
  if (last == null) return null;
  const ts = num(s.last.ts);
  return {
    last,
    change: num(s.change?.change),
    priorClose: num(s['prior-close']?.priorClose),
    at: ts == null ? now : ts * 1000,
  };
}

// Snapshots keyed by conid@exchange; a key asked but not answered with a price comes back null so the store counts it.
function parseQuotes(calls: IbCall[], asks: Ask[], now: number): Record<string, WorldQuote | null> {
  const byConid = new Map(asks.map((a) => [a.conid, a.key]));
  const out: Record<string, WorldQuote | null> = Object.fromEntries(asks.map((a) => [a.key, null]));
  for (const c of calls) {
    if (c.error || !c.name.endsWith('get_price_snapshot')) continue;
    let res: Obj;
    try {
      res = JSON.parse(c.result);
    } catch {
      continue;
    }
    for (const [id, s] of Object.entries(res ?? {}) as [string, Obj][]) {
      const key = byConid.get(Number(id.split('@')[0]));
      const quote = snapshotQuote(s, now);
      if (key && quote) out[key] = quote;
    }
  }
  return out;
}

// One region's daily sync: quotes for its entries, the macro strip and the FX pairs for market cap, then the daily
// closes missing since each entry's last stored bar (entries without history wait for the backfill). Success marks the
// region day synced; a failure records it on the region and keeps the data already stored.
export async function syncRegion(region: Region, now = Date.now(), timing: Timing = TIMING) {
  try {
    const w = await worldData();
    const own = dedupe(WORLD_UNIVERSE.filter((e) => e.region === region.id).map((e) => askFor(e, w)));
    const fx = CAP_FX.flatMap((p) => {
      const r = w.resolved[p.key];
      return r?.status === 'ok' ? [{ key: p.key, conid: r.conid, secType: 'CASH', quote: 'IDEALPRO' }] : [];
    });
    const quoted = dedupe([...own, ...MACRO.map((e) => askFor(e, w)), ...fx]);
    for (const calls of worldBatches(quoted, 'quotes')) {
      const asked = new Set(
        calls.flatMap((c) => c.input.contract_id_exs as string[]).map((x) => Number(x.split('@')[0])),
      );
      await saveQuotes(
        parseQuotes(
          await run(calls, timing),
          quoted.filter((a) => asked.has(a.conid)),
          now,
        ),
        now,
      );
    }
    const today = zoneTime(now, region.zone).day;
    const topup = (
      await Promise.all(
        own.map(async (a): Promise<Ask> => {
          const last = (await readHistory(a.key)).at(-1)?.day;
          return { ...a, period: last ? historyPeriod(last, today) : null };
        }),
      )
    ).filter((a) => a.period);
    const keys = Object.fromEntries(topup.map((a) => [a.conid, a.key]));
    for (const calls of worldBatches(topup, 'topup')) {
      const { bars } = parseToolCalls(await run(calls, timing), keys, now);
      for (const [key, b] of Object.entries(bars)) if (b.length) await saveWorldBars(key, b);
    }
    await regionSynced(region.id, now);
    return await worldData();
  } catch (e) {
    await regionFailed(region.id, errText(e), now);
    throw e;
  }
}

const BACKFILL_QUERIES = 3;
// worldBatches puts 4 backfilled instruments in a query.
const PER_QUERY = 4;

// Runs one backfill query (daily TWO_YEARS plus every weekly bar per instrument) and stores what came back; an
// instrument whose calls all failed is left for the next tick, any answer (however short) records historyFrom.
async function backfill(items: QueueItem[], now: number, timing: Timing) {
  const keys = Object.fromEntries(items.map((a) => [a.conid, a.key]));
  for (const calls of worldBatches(items, 'backfill')) {
    const done = await run(calls, timing);
    const answered = new Set(
      done
        .filter((c) => !c.error && c.name.endsWith('get_price_history'))
        .map((c) => Number((c.input as Obj)?.contract_id)),
    );
    const { bars } = parseToolCalls(done, keys, now);
    for (const a of items) if (answered.has(a.conid)) await saveBackfill(a.key, bars[a.key] ?? [], now);
  }
}

// One background backfill tick: at most 3 queries from the queue (opened instruments first), none when a region sync
// is due within 15 minutes. A failure records the error and keeps what earlier queries stored.
export async function backfillTick(now = Date.now(), timing: Timing = TIMING) {
  try {
    await backfill(backfillQueue(await worldData(), now).slice(0, BACKFILL_QUERIES * PER_QUERY), now, timing);
    return await worldData();
  } catch (e) {
    await recordWorldError(errText(e), now);
    throw e;
  }
}

export type OpenContract = { symbol: string; conid: number; exchange: string; secType: string; currency: string };

// Where IB prices an opened contract: stocks and gold on SMART, everything else on its own exchange.
const quoteFor = (c: OpenContract) =>
  WORLD_UNIVERSE.find((e) => e.conid === c.conid)?.quote ??
  (c.secType === 'STK' || c.secType === 'CMDTY' ? 'SMART' : c.exchange);

// Opens a searched contract: registers it, quotes it, and backfills its history, or on a later open asks only the
// days missing since its last stored close.
export async function openInstrument(c: OpenContract, now = Date.now(), timing: Timing = TIMING) {
  const key = instrumentKey(c.symbol, c.exchange, c.secType, c.currency);
  const ask: QueueItem = { key, conid: c.conid, secType: c.secType, quote: quoteFor(c) };
  try {
    await addOpened(ask, now);
    for (const calls of worldBatches([ask], 'quotes'))
      await saveQuotes(parseQuotes(await run(calls, timing), [ask], now), now);
    const last = (await readHistory(key)).at(-1)?.day;
    if (!last) await backfill([ask], now, timing);
    else {
      const period = historyPeriod(last, zoneTime(now, 'America/New_York').day);
      for (const calls of worldBatches([{ ...ask, period }], 'topup')) {
        const { bars } = parseToolCalls(await run(calls, timing), { [c.conid]: key }, now);
        if (bars[key]?.length) await saveWorldBars(key, bars[key]);
      }
    }
    return { key };
  } catch (e) {
    await recordWorldError(errText(e), now);
    throw e;
  }
}
