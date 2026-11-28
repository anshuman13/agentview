import { addRows, financeData, financeRemote, forwardFinance, importFile, uploadStatement } from '../integrations/finance.js';
import { startSync, syncing } from '../integrations/financeSync.js';
import { entry, type Ctx, type Entry } from './routeTypes.js';

// The Finance page on web and phone, and the finance agent tool. On the laptop every call goes to the mini.
export function financeRoutes(remote = financeRemote()): Record<string, Entry<Ctx>> {
  const local: Record<string, Entry<Ctx>> = {
    'GET /api/finance': entry(async () => ({ ...(await financeData()), syncing: syncing() })),
    'POST /api/finance/upload': entry(({ req, url }) => uploadStatement(req, url.searchParams.get('name') ?? '')),
    'POST /api/finance/sync': entry(() => startSync()),
    'POST /api/finance/import': entry(({ body }) => importFile(body), true),
    'POST /api/finance/rows': entry(({ body }) => addRows(body.kind, body.rows), true),
  };
  if (!remote) return local;
  return Object.fromEntries(Object.keys(local).map((k) => [k, entry<Ctx>(({ req, url }) => forwardFinance(remote, req, url))]));
}
