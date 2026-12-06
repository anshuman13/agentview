import os from 'node:os';
import path from 'node:path';
import { jsonFile } from '../../../shared/node/json.js';
import { NotFound } from '../../../shared/node/http.js';
import { readHistory, saveBars, stockView } from './market.js';
import { zoneTime, type Bar, type Quote, type WatchEntry } from '../../../shared/finance/market.js';
import {
  NO_CONTRACT,
  REGIONS,
  WORLD_UNIVERSE,
  worldRow,
  worldView,
  type Opened,
  type RegionId,
  type RegionState,
  type Resolved,
  type WorldQuote,
  type WorldState,
} from '../../../shared/finance/world.js';

// world.json: the shared WorldState plus the store's bookkeeping: when each key was resolved, how many syncs in a row
// gave it no price, and the last error outside a region sync (resolve, backfill, open).
export type WorldFile = WorldState & {
  resolvedAt: Record<string, number>;
  empty: Record<string, number>;
  error?: { message: string; at: number };
};

const DIR = path.join(os.homedir(), '.agentview', 'finance');
const empty = (): WorldFile => ({
  resolved: {},
  quotes: {},
  historyFrom: {},
  opened: [],
  regions: {},
  resolvedAt: {},
  empty: {},
});
const store = jsonFile<WorldFile | null>(path.join(DIR, 'world.json'), null);

export const NO_PRICES = 'IB returns no prices (market data subscription?)';
const EMPTY_SYNCS = 3;
const RERESOLVE = 7 * 86_400_000;
const OPENED_SHOWN = 10;

const update = (fn: (w: WorldFile) => WorldFile) => store.update((w) => fn({ ...empty(), ...w })) as Promise<WorldFile>;
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const regionDay = (id: RegionId, now: number) => {
  const region = REGIONS.find((r) => r.id === id);
  if (!region) throw new TypeError(`Unknown region ${id}`);
  return zoneTime(now, region.zone).day;
};

export const worldData = async (): Promise<WorldFile> => ({ ...empty(), ...(await store.read()) });

// Universe keys to resolve: never resolved, unavailable and last tried a week or more ago, or stored without a
// contract that the universe now has a contract id for.
export async function toResolve(now = Date.now()) {
  const w = await worldData();
  return WORLD_UNIVERSE.filter((e) => {
    const r = w.resolved[e.key];
    if (r?.status === 'unavailable' && e.conid != null && r.reason === NO_CONTRACT) return true;
    return !r || (r.status === 'unavailable' && now - (w.resolvedAt[e.key] ?? 0) >= RERESOLVE);
  });
}

export const saveResolved = (found: Record<string, Resolved>, now = Date.now()) =>
  update((w) => ({
    ...w,
    resolved: { ...w.resolved, ...found },
    resolvedAt: { ...w.resolvedAt, ...Object.fromEntries(Object.keys(found).map((k) => [k, now])) },
    empty: Object.fromEntries(Object.entries(w.empty).filter(([k]) => !(k in found))),
  }));

// Stores a sync's snapshots. A key asked but without a price keeps its old quote and counts an empty sync; after 3 in a
// row a resolved key with no stored history becomes unavailable. A priced quote resets the count.
export async function saveQuotes(quotes: Record<string, WorldQuote | null>, now = Date.now()) {
  const blank = Object.entries(quotes)
    .filter(([, q]) => q?.last == null)
    .map(([k]) => k);
  const noHistory = new Set<string>();
  for (const k of blank) if (!(await readHistory(k)).length) noHistory.add(k);
  return update((w) => {
    const priced = Object.entries(quotes).filter((e): e is [string, WorldQuote] => e[1]?.last != null);
    const counts = { ...w.empty };
    for (const [k] of priced) delete counts[k];
    for (const k of blank) counts[k] = (counts[k] ?? 0) + 1;
    const resolved = { ...w.resolved };
    for (const k of blank) {
      if (counts[k] >= EMPTY_SYNCS && noHistory.has(k) && resolved[k]?.status === 'ok')
        resolved[k] = { status: 'unavailable', reason: NO_PRICES };
    }
    const changed = Object.keys(resolved).filter((k) => resolved[k] !== w.resolved[k]);
    return {
      ...w,
      resolved,
      empty: counts,
      quotes: { ...w.quotes, ...Object.fromEntries(priced) },
      resolvedAt: { ...w.resolvedAt, ...Object.fromEntries(changed.map((k) => [k, now])) },
    };
  });
}

// Appends closes to a key's history file (shared with the watchlist); a day already stored is replaced, not repeated.
export const saveWorldBars = (key: string, bars: Bar[]) => saveBars(key, bars);

// Stores a backfill and records the first stored day once, however short the history, so it is not retried.
export async function saveBackfill(key: string, bars: Bar[], now = Date.now()) {
  const merged = await saveBars(key, bars);
  await update((w) =>
    w.historyFrom[key] ? w : { ...w, historyFrom: { ...w.historyFrom, [key]: merged[0]?.day ?? utcDay(now) } },
  );
  return merged;
}

const setRegion = (id: RegionId, fn: (s: RegionState) => RegionState) =>
  update((w) => ({ ...w, regions: { ...w.regions, [id]: fn(w.regions[id] ?? {}) } }));

// A region sync that worked marks the region day synced and clears its tries and error.
export const regionSynced = (id: RegionId, now = Date.now()) => setRegion(id, () => ({ synced: regionDay(id, now) }));

// A failed region sync keeps the data and records the error and the try, counted per region day.
export const regionFailed = (id: RegionId, message: string, now = Date.now()) =>
  setRegion(id, (s) => {
    const day = regionDay(id, now);
    return { ...s, tryDay: day, tries: s.tryDay === day ? (s.tries ?? 0) + 1 : 1, lastTry: now, error: message };
  });

export const recordWorldError = (message: string | null, now = Date.now()) =>
  update(({ error: _, ...w }) => (message ? { ...w, error: { message, at: now } } : w));

// Registers an opened instrument, or moves it to the top when it was opened before.
export const addOpened = (o: Omit<Opened, 'at'>, now = Date.now()) =>
  update((w) => ({
    ...w,
    opened: [{ ...w.opened.find((x) => x.key === o.key), ...o, at: now }, ...w.opened.filter((x) => x.key !== o.key)],
  }));

// The tracked or opened key that has this IB contract id, or null.
export async function keyForConid(conid: number) {
  const w = await worldData();
  const tracked = WORLD_UNIVERSE.find((e) => {
    const r = w.resolved[e.key];
    return r?.status === 'ok' && !r.via ? r.conid === conid : e.conid === conid;
  });
  return tracked?.key ?? w.opened.find((o) => o.conid === conid)?.key ?? null;
}

export async function openedList(n = OPENED_SHOWN) {
  return [...(await worldData()).opened].sort((a, b) => b.at - a.at).slice(0, n);
}

// The Markets payload from world.json and every universe key's stored closes.
export async function worldPayload(now = Date.now()) {
  const w = await worldData();
  const closes: Record<string, Bar[]> = {};
  for (const e of WORLD_UNIVERSE) closes[e.key] = await readHistory(e.key);
  return worldView(w, closes, now);
}

const BY_KEY = new Map(WORLD_UNIVERSE.map((e) => [e.key, e]));

// One instrument page: a tracked key's Markets row, or an opened key's stored quote, with every stored close (a proxied
// index reads its ETF's history). An opened key with no quote and no closes yet is pending.
export async function instrumentView(key: string, now = Date.now()) {
  const w = await worldData();
  const e = BY_KEY.get(key);
  const opened = w.opened.find((x) => x.key === key) ?? null;
  if (!e && !opened) throw new NotFound(`${key} is not on Markets or opened`);
  const r = w.resolved[key];
  const k = (r?.status === 'ok' && r.via) || key;
  const bars = await readHistory(k);
  const row = e ? worldRow(e, w, { [k]: bars }, now) : null;
  const quote = w.quotes[k] ?? null;
  return {
    key,
    row,
    opened,
    quote,
    bars,
    historyFrom: w.historyFrom[k] ?? null,
    status: row?.status ?? (quote || bars.length ? 'ok' : 'pending'),
    reason: row?.reason ?? null,
  };
}

// A stored Markets quote as a stock page quote, with the day change in percent.
function stockQuote(symbol: string, q: WorldQuote): Quote {
  const prior = q.priorClose ?? (q.last != null && q.change != null ? q.last - q.change : null);
  return {
    symbol,
    last: q.last,
    at: q.at,
    dayAbs: q.change,
    dayPct: q.change != null && prior ? Math.round((q.change / prior) * 10_000) / 100 : null,
    ytdPct: null,
    high52: null,
    low52: null,
    divYield: null,
    hv: null,
    iv: null,
  };
}

// The stock page for a watchlist symbol, or for a tracked or opened stock that is not on the watchlist.
export async function stockFor(symbol: string, now = Date.now()) {
  try {
    return { ...(await stockView(symbol, now)), watched: true };
  } catch (err) {
    if (!(err instanceof NotFound)) throw err;
  }
  const w = await worldData();
  const e = BY_KEY.get(symbol);
  const o = w.opened.find((x) => x.key === symbol);
  if ((e ?? o)?.secType !== 'STK') throw new NotFound(`${symbol} is not on the watchlist or Markets`);
  const r = w.resolved[symbol];
  const entry: WatchEntry = {
    symbol,
    name: e?.name ?? o?.name ?? '',
    conid: (r?.status === 'ok' ? r.conid : null) ?? e?.conid ?? o?.conid ?? null,
    exchange: e?.exchange ?? o?.exchange ?? '',
    secType: 'STK',
    currency: e?.currency ?? o?.currency ?? '',
    added: '',
    source: 'user',
  };
  const q = w.quotes[symbol];
  const quote = q ? stockQuote(symbol, q) : null;
  return { entry, quote, bars: await readHistory(symbol), earnings: null, options: null, watched: false };
}
