import {
  addRows,
  financeData,
  financeRemote,
  forwardFinance,
  importFile,
  uploadStatement,
} from '../integrations/finance.js';
import {
  addSymbol,
  loadingHistory,
  openHit,
  refreshOptions,
  searchSymbols,
  startSync,
  syncing,
  syncMarkets,
} from '../integrations/financeSync.js';
import { changePersonal, importPayslips, investmentsNok, personalData } from '../integrations/personal.js';
import { marketView, removeFromWatchlist } from '../integrations/market.js';
import { instrumentView, openedList, stockFor, worldPayload } from '../integrations/world.js';
import { BadRequest } from '../../../shared/node/http.js';
import { z } from 'zod';
import type { PersonalChange } from '../../../shared/finance/personal.js';
import { entry, objectBody, type Ctx, type Entry } from './routeTypes.js';

function symbolParam(url: URL, name = 'symbol') {
  const s = url.searchParams.get(name)?.trim().toUpperCase();
  if (!s) throw new BadRequest(`${name} is required`);
  return s;
}

// A tracked or opened instrument; a stock also carries its stock page.
async function instrument(key: string) {
  const v = await instrumentView(key);
  const stock =
    v.row?.kind === 'stock' || v.row?.kind === 'etf' || v.opened?.secType === 'STK' ? await stockFor(key) : null;
  return { ...v, loading: loadingHistory(key), stock };
}

// The Finance page on web and phone, and the finance agent tool. On the laptop every call goes to the mini.
export function financeRoutes(remote = financeRemote()): Record<string, Entry<Ctx>> {
  const local: Record<string, Entry<Ctx>> = {
    'GET /api/finance': entry(async () => ({ ...(await financeData()), syncing: syncing() })),
    'POST /api/finance/upload': entry(({ req, url }) => uploadStatement(req, url.searchParams.get('name') ?? '')),
    'POST /api/finance/sync': entry(({ url }) =>
      url.searchParams.get('view') === 'markets' ? syncMarkets() : startSync(),
    ),
    'POST /api/finance/import': entry(({ body }) => importFile(body), objectBody),
    'POST /api/finance/rows': entry(
      ({ body }) => addRows(body.kind, body.rows),
      z.object({ kind: z.unknown(), rows: z.unknown() }),
    ),
    'GET /api/finance/market': entry(async () => ({ ...(await marketView()), syncing: syncing() })),
    'GET /api/finance/stock': entry(({ url }) => stockFor(symbolParam(url))),
    'GET /api/finance/world': entry(async () => ({ ...(await worldPayload()), syncing: syncing() })),
    'GET /api/finance/instrument': entry(({ url }) => instrument(symbolParam(url, 'key'))),
    'POST /api/finance/open': entry(({ body, url }) => openHit(body, url.searchParams.get('wait') === '1'), objectBody),
    'GET /api/finance/opened': entry(() => openedList()),
    'GET /api/finance/search': entry(({ url }) => searchSymbols(url.searchParams.get('q') ?? '')),
    'POST /api/finance/watchlist': entry(({ body }) => addSymbol(body), objectBody),
    'DELETE /api/finance/watchlist': entry(async ({ url }) => {
      const symbol = symbolParam(url);
      await removeFromWatchlist(symbol);
      return { removed: symbol };
    }),
    'GET /api/finance/personal': entry(async () => ({
      data: await personalData(),
      investments: await investmentsNok(),
    })),
    'POST /api/finance/personal': entry(
      ({ body }) => changePersonal(body as PersonalChange),
      z.looseObject({ kind: z.string() }),
    ),
    'POST /api/finance/personal/import': entry(
      ({ body }) => importPayslips(body),
      z.object({ path: z.string().optional(), password: z.string().optional() }),
    ),
    'POST /api/finance/options': entry(async ({ url }) => ({ options: await refreshOptions(symbolParam(url)) })),
  };
  if (!remote) return local;
  return Object.fromEntries(
    Object.keys(local).map((k) => [k, entry<Ctx>(({ req, url }) => forwardFinance(remote, req, url))]),
  );
}
