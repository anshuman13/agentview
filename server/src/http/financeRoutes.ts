import { addRows, financeData, financeRemote, forwardFinance, importFile, uploadStatement } from '../integrations/finance.js';
import { addSymbol, refreshOptions, searchSymbols, startSync, syncing } from '../integrations/financeSync.js';
import { marketView, removeFromWatchlist, stockView } from '../integrations/market.js';
import { BadRequest } from '../json.js';
import { entry, type Ctx, type Entry } from './routeTypes.js';

function symbolParam(url: URL) {
  const s = url.searchParams.get('symbol')?.trim().toUpperCase();
  if (!s) throw new BadRequest('symbol is required');
  return s;
}

// The Finance page on web and phone, and the finance agent tool. On the laptop every call goes to the mini.
export function financeRoutes(remote = financeRemote()): Record<string, Entry<Ctx>> {
  const local: Record<string, Entry<Ctx>> = {
    'GET /api/finance': entry(async () => ({ ...(await financeData()), syncing: syncing() })),
    'POST /api/finance/upload': entry(({ req, url }) => uploadStatement(req, url.searchParams.get('name') ?? '')),
    'POST /api/finance/sync': entry(() => startSync()),
    'POST /api/finance/import': entry(({ body }) => importFile(body), true),
    'POST /api/finance/rows': entry(({ body }) => addRows(body.kind, body.rows), true),
    'GET /api/finance/market': entry(async () => ({ ...(await marketView()), syncing: syncing() })),
    'GET /api/finance/stock': entry(({ url }) => stockView(symbolParam(url))),
    'GET /api/finance/search': entry(({ url }) => searchSymbols(url.searchParams.get('q') ?? '')),
    'POST /api/finance/watchlist': entry(({ body }) => addSymbol(body), true),
    'DELETE /api/finance/watchlist': entry(async ({ url }) => {
      const symbol = symbolParam(url);
      await removeFromWatchlist(symbol);
      return { removed: symbol };
    }),
    'POST /api/finance/options': entry(async ({ url }) => ({ options: await refreshOptions(symbolParam(url)) })),
  };
  if (!remote) return local;
  return Object.fromEntries(Object.keys(local).map((k) => [k, entry<Ctx>(({ req, url }) => forwardFinance(remote, req, url))]));
}
