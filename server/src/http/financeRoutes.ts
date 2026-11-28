import { addRows, financeData, importFile, uploadStatement } from '../integrations/finance.js';
import { startSync, syncing } from '../integrations/financeSync.js';
import { entry, type Ctx, type Entry } from './routeTypes.js';

// The Finance page on web and phone, and the finance agent tool.
export function financeRoutes(): Record<string, Entry<Ctx>> {
  return {
    'GET /api/finance': entry(async () => ({ ...(await financeData()), syncing: syncing() })),
    'POST /api/finance/upload': entry(({ req, url }) => uploadStatement(req, url.searchParams.get('name') ?? '')),
    'POST /api/finance/sync': entry(() => startSync()),
    'POST /api/finance/import': entry(({ body }) => importFile(body), true),
    'POST /api/finance/rows': entry(({ body }) => addRows(body.kind, body.rows), true),
  };
}
