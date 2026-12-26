import path from 'node:path';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { jsonFile } from '../../../../shared/node/json.js';
import { BadRequest, readBytes, type Body } from '../../../../shared/node/http.js';
import { loadSettings } from '../../settings.js';
import { errText, ymd } from '../../../../shared/util.js';
import { hubBase, hubServer } from '../assistant.js';
import { financeDir } from './history.js';
import { inNok } from './nokRate.js';
import {
  cleanRows,
  emptyFinance,
  mergeImport,
  NOT_STATEMENT,
  summary,
  totalChange,
  parseActivityStatement,
  type FinanceData,
  type FinanceImport,
  type RowKind,
  wholeNok,
} from '../../../../shared/finance/finance.js';
import { joinUnknownIb } from '../../../../shared/finance/ibAccount.js';

const store = jsonFile<FinanceData>(() => path.join(financeDir(), 'finance.json'), emptyFinance());
const MAX_FILE = 20_000_000;
const TOO_BIG = 'Statements over 20 MB cannot be added';

export type ImportResult = { added: number; holdings: number; skipped: number; message: string; total?: string };

const safeName = (name: string) =>
  path
    .basename(name)
    .replace(/[^\w.-]+/g, '-')
    .slice(-80) || 'statement.csv';

export const financeData = () => store.read();

export async function saveImports(imports: FinanceImport[], now = Date.now()): Promise<ImportResult> {
  const r = { added: 0, holdings: 0, skipped: 0 };
  let total = '';
  await store.update((d) => {
    for (const imp of imports) {
      const joined = joinUnknownIb(d, imp.account.id);
      const twice = Math.round(summary(d).totalNok - summary(joined).totalNok);
      const m = mergeImport(joined, imp, now);
      total = totalChange(joined, m.data, imp, m.left);
      if (twice > 0) total += `. ${wholeNok(twice)} that counted twice now counts once`;
      // A first sync can end after the statement with the account number was added.
      d = joinUnknownIb(m.data, imp.account.id);
      r.added += m.added;
      r.holdings += m.holdings;
      r.skipped += m.skipped;
    }
    return d;
  });
  return {
    ...r,
    total,
    message: `Added ${r.added} transaction${r.added === 1 ? '' : 's'}, ${r.holdings} holding${r.holdings === 1 ? '' : 's'} (${r.skipped} already there)`,
  };
}

export async function importStatement(bytes: Buffer, name: string, now = Date.now()) {
  const file = `${ymd(now)}-${safeName(name)}`;
  const imp = parseActivityStatement(bytes.toString('utf8'), file);
  if (!imp) throw new BadRequest(NOT_STATEMENT);
  const uploads = path.join(financeDir(), 'uploads');
  await mkdir(uploads, { recursive: true });
  await writeFile(path.join(uploads, file), bytes);
  const saved = await saveImports([{ ...imp, holdings: await inNok(imp.holdings) }], now);
  return { ...saved, message: `${saved.message}. ${saved.total}` };
}

export async function uploadStatement(req: Body, name: string) {
  return importStatement(await readBytes(req, MAX_FILE, TOO_BIG), name);
}

export async function importFile(body: Record<string, unknown>) {
  if (typeof body.text === 'string' && body.text.trim())
    return importStatement(Buffer.from(body.text), String(body.name || 'statement.csv'));
  const file = typeof body.path === 'string' ? body.path.trim() : '';
  if (!file) throw new BadRequest('Give a statement path or text');
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new BadRequest(`No file at ${file}`);
  if (info.size > MAX_FILE) throw new BadRequest(TOO_BIG);
  return importStatement(await readFile(file), file);
}

export async function addRows(kind: unknown, rows: unknown, now = Date.now()) {
  if (kind !== 'transactions' && kind !== 'holdings') throw new BadRequest('kind must be transactions or holdings');
  const clean = cleanRows(kind as RowKind, rows, ymd(now));
  if ('error' in clean) throw new BadRequest(clean.error);
  return saveImports(clean.imports, now);
}

export async function recordSyncError(accountId: string, message: string, now = Date.now()) {
  await store.update((d) => {
    const old = d.accounts.find((a) => a.id === accountId);
    const account = {
      ...(old ?? { id: accountId, name: accountId, baseCurrency: 'NOK', updatedAt: 0, source: 'IB sync' }),
      lastError: { message, at: now },
    };
    return { ...d, accounts: old ? d.accounts.map((a) => (a === old ? account : a)) : [...d.accounts, account] };
  });
}

export function financeRemote(hub = hubBase(), financeUrl = loadSettings().financeUrl) {
  const server = hubServer(hub);
  return server && (financeUrl || server).replace(/\/+$/, '');
}

export async function readFinance(remote = financeRemote()): Promise<FinanceData> {
  return remote ? readMini(remote, '/api/finance') : financeData();
}

export async function readMini<T>(remote: string, pathAndQuery: string): Promise<T> {
  const url = `${remote}${pathAndQuery}`;
  const r = await forwardFinance(remote, new Request(url), new URL(url));
  const v = JSON.parse(r.text);
  if (r.status !== 200 || v.error) throw new Error(v.error ?? `Mini answered HTTP ${r.status}`);
  return v;
}

export async function writeFinance(
  route: 'import' | 'rows',
  body: Record<string, unknown>,
  remote = financeRemote(),
): Promise<ImportResult> {
  if (!remote) return route === 'import' ? importFile(body) : addRows(body.kind, body.rows);
  return postMini(remote, `/api/finance/${route}`, body);
}

export async function postMini<T>(remote: string, pathAndQuery: string, body: Record<string, unknown>): Promise<T> {
  const url = `${remote}${pathAndQuery}`;
  const r = await forwardFinance(
    remote,
    new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    new URL(url),
  );
  const v = JSON.parse(r.text);
  if (r.status !== 200 || v.error) throw new Error(v.error ?? `Mini answered HTTP ${r.status}`);
  return v;
}

export async function forwardFinance(
  remote: string,
  req: Request,
  url: URL,
): Promise<{ status: number; text: string }> {
  try {
    const post = req.method !== 'GET';
    const r = await fetch(`${remote}${url.pathname}${url.search}`, {
      method: req.method,
      headers: post ? { 'content-type': req.headers.get('content-type') ?? 'application/octet-stream' } : undefined,
      body: post ? await req.arrayBuffer() : undefined,
      signal: AbortSignal.timeout(120_000),
    });
    const text = await r.text();
    const isJson = /\bjson\b/.test(r.headers.get('content-type') ?? '') && text.trim().length > 0;
    return {
      status: r.status,
      text: isJson ? text : JSON.stringify({ error: `Mini not reachable: HTTP ${r.status}` }),
    };
  } catch (err) {
    return { status: 502, text: JSON.stringify({ error: `Mini not reachable: ${errText(err)}` }) };
  }
}
