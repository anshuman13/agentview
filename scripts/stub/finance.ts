// What Finance changes on the stub: its POST and DELETE routes answer by the server's own rules, and the change stays over
// the pages of stub.ts until the stub stops. `empty` shows Finance before it has any data of yours, `stale` with a few
// numbers that are old and incomplete.
import {
  emptyFinance,
  IB_NOT_CONNECTED,
  mergeImport,
  NOT_STATEMENT,
  parseActivityStatement,
  type FinanceData,
  type StatementImport,
} from '../../shared/finance/finance';
import {
  addSnapshot,
  applyChange,
  emptyPersonal,
  netWorth,
  type PersonalChange,
  type PersonalData,
} from '../../shared/finance/personal';
import type { WorldSection, WorldView } from '../../shared/finance/world';

type Personal = { data: PersonalData; investments: number | null };
type Watched = { symbol: string; source: string };
type Market = { watchlist: Watched[]; quotes: Record<string, { at: number }> };
interface Pages {
  // A page as a GET answers it now.
  get: (path: string) => unknown;
  stock: (symbol: string) => { options: unknown } | null;
}

let blank = false;
let stale = false;
let personal: Personal | null = null;
let imports: StatementImport[] = [];
let added: Watched[] = [];
const removed = new Set<string>();
// When the options of a symbol were last asked for.
export const refreshed = new Map<string, number>();

const today = () => new Date().toISOString().slice(0, 10);
const refuse = (error: string, status = 400) => Response.json({ error }, { status });

// Takes back every change; `empty` leaves no account, holding, own number or watched symbol. In `stale` no sync worked
// since yesterday 22:41, there are no buys, sells or dividends, and the pension is known since a week ago only.
export function setFinance(state: string): boolean {
  if (state !== 'empty' && state !== 'filled' && state !== 'stale') return false;
  blank = state === 'empty';
  stale = state === 'stale';
  personal = blank ? { data: emptyPersonal(), investments: null } : null;
  imports = [];
  added = [];
  removed.clear();
  refreshed.clear();
  return true;
}

const lastGood = () => new Date(Date.now() - 86_400_000).setHours(22, 41, 0, 0);
const lastError = () => ({ message: IB_NOT_CONNECTED, at: Date.now() - 3_600_000 });

function staleWorld(w: WorldView): WorldView {
  const old = <T extends WorldSection>(s: T): T => ({
    ...s,
    rows: s.rows.map((r) => ({ ...r, at: r.at && lastGood() })),
    asOf: lastGood(),
    error: IB_NOT_CONNECTED,
  });
  return {
    ...w,
    macro: old(w.macro),
    regions: w.regions.map(old),
    companies: old(w.companies),
    sectors: old(w.sectors),
  };
}

function stalePage(path: string, page: unknown): unknown {
  if (path === '/api/finance') {
    const d = page as FinanceData;
    return {
      ...d,
      accounts: d.accounts.map((a) => ({ ...a, updatedAt: lastGood(), lastError: lastError() })),
      txns: d.txns.filter((t) => t.type === 'other'),
    };
  }
  if (path === '/api/finance/market') {
    const m = page as Market;
    const quotes = Object.fromEntries(Object.entries(m.quotes).map(([s, q]) => [s, { ...q, at: lastGood() }]));
    return { ...m, quotes, sync: { lastRun: lastGood(), lastError: lastError() } };
  }
  if (path === '/api/finance/world') return staleWorld(page as WorldView);
  if (path === '/api/finance/personal') {
    const p = page as Personal;
    const snapshots = p.data.snapshots.map((s, i, all) =>
      i < all.length - 7 ? { ...s, pension: 0, total: s.total - s.pension } : s,
    );
    return { ...p, data: { ...p.data, snapshots } };
  }
  return page;
}

// The page of a GET with what was changed since.
export function financeGet(path: string, first: unknown): unknown {
  const page = stale ? stalePage(path, first) : first;
  if (path === '/api/finance/personal') return personal ?? page;
  if (path === '/api/finance') {
    const start = { ...(page as FinanceData), ...(blank ? emptyFinance() : {}) };
    return { ...start, ...imports.reduce((d, i) => mergeImport(d, i, Date.now()).data, start) };
  }
  if (path === '/api/finance/market') {
    const { watchlist, ...rest } = page as Market;
    const kept = blank ? [] : watchlist.filter((w) => !removed.has(w.symbol));
    return { ...rest, watchlist: [...kept, ...added] };
  }
  return page;
}

function changePersonal(body: string, pages: Pages) {
  const now = pages.get('/api/finance/personal') as Personal;
  const r = applyChange(now.data, JSON.parse(body) as PersonalChange, today());
  if ('error' in r) return refuse(r.error);
  const worth = netWorth(r.data, now.investments);
  personal = { ...now, data: addSnapshot(r.data, today(), worth) };
  return Response.json({ data: personal.data, netWorth: worth });
}

function upload(body: string, name: string, pages: Pages) {
  const statement = parseActivityStatement(body, name);
  if (!statement) return refuse(NOT_STATEMENT);
  const r = mergeImport(pages.get('/api/finance') as FinanceData, statement, Date.now());
  imports.push(statement);
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
  const message = `Added ${count(r.added, 'transaction')}, ${count(r.holdings, 'holding')} (${r.skipped} already there)`;
  return Response.json({ added: r.added, holdings: r.holdings, skipped: r.skipped, message });
}

const watchlist = (pages: Pages) => (pages.get('/api/finance/market') as Market).watchlist;

function watch(body: string, pages: Pages) {
  const hit = JSON.parse(body) as Watched;
  if (watchlist(pages).some((w) => w.symbol === hit.symbol)) return Response.json({ added: [] });
  // One of the first list that was removed comes back as it was.
  if (!removed.delete(hit.symbol))
    added.push({ ...hit, currency: 'USD', added: today(), source: 'user' } as unknown as Watched);
  return Response.json({ added: [hit.symbol] });
}

function unwatch(symbol: string, pages: Pages) {
  const entry = watchlist(pages).find((w) => w.symbol === symbol);
  if (!entry) return refuse(`${symbol} is not on the watchlist`, 404);
  if (entry.source === 'holding') return refuse('Held in your portfolio');
  if (added.includes(entry)) added = added.filter((w) => w !== entry);
  else removed.add(symbol);
  return Response.json({ removed: symbol });
}

function options(symbol: string, pages: Pages) {
  if (!watchlist(pages).some((w) => w.symbol === symbol)) return refuse(`${symbol} is not on the watchlist`, 404);
  refreshed.set(symbol, Date.now());
  return Response.json({ options: pages.stock(symbol)?.options ?? null });
}

// The answer to a write, null for a route that is not one of these.
export function financeWrite(method: string, u: URL, body: string, pages: Pages): Response | null {
  const symbol = (u.searchParams.get('symbol') ?? '').toUpperCase();
  switch (`${method} ${u.pathname}`) {
    case 'POST /api/finance/personal':
      return changePersonal(body, pages);
    case 'POST /api/finance/upload':
      return upload(body, u.searchParams.get('name') || 'statement.csv', pages);
    case 'POST /api/finance/watchlist':
      return watch(body, pages);
    case 'DELETE /api/finance/watchlist':
      return unwatch(symbol, pages);
    case 'POST /api/finance/options':
      return options(symbol, pages);
    default:
      return null;
  }
}
