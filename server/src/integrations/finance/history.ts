import os from 'node:os';
import path from 'node:path';
import type { Bar } from '../../../../shared/finance/market.js';
import { readJson } from '../../../../shared/node/json.js';

// Read per call, not at import, so a test that stubs HOME after another file loaded this one still gets its own dir.
export const financeDir = () => path.join(os.homedir(), '.mekk', 'finance');

export const historyFile = (symbol: string) =>
  path.join(financeDir(), 'history', `${symbol.replace(/[^\w.-]/g, '_').replace(/^\./, '_')}.json`);

export const readHistory = (symbol: string) => readJson<Bar[]>(historyFile(symbol), []);
