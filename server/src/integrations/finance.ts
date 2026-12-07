import os from 'node:os';
import path from 'node:path';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { jsonFile } from '../../../shared/node/json.js';
import { BadRequest, readBytes, type Body } from '../../../shared/node/http.js';
import { loadSettings } from '../settings.js';
import { errText, ymd } from '../../../shared/util.js';
import { hubBase } from './assistant.js';
import {
  cleanRows,
  emptyFinance,
  mergeImport,
  NOT_STATEMENT,
  parseActivityStatement,
  type FinanceData,
  type FinanceImport,
  type RowKind,
} from '../../../shared/finance/finance.js';

// Read per call, not at import, so a test that stubs HOME after another file loaded this one still gets its own dir.
export const financeDir = () => path.join(os.homedir(), '.agentview', 'finance');
const store = jsonFile<FinanceData>(() => path.join(financeDir(), 'finance.json'), emptyFinance());
const MAX_FILE = 20_000_000;
const TOO_BIG = 'Statements over 20 MB cannot be added';

export type ImportResult = { added: number; holdings: number; skipped: number; message: string };

const safeName = (name: string) =>
  path
    .basename(name)
    .replace(/[^\w.-]+/g, '-')
    .slice(-80) || 'statement.csv';

export const financeData = () => store.read();

// Merges the imports in one write and answers with the counts the tool and the upload sheet show.
export async function saveImports(imports: FinanceImport[], now = Date.now()): Promise<ImportResult> {
  const r = { added: 0, holdings: 0, skipped: 0 };
  await store.update((d) => {
    for (const imp of imports) {
      const m = mergeImport(d, imp, now);
      d = m.data;
      r.added += m.added;
      r.holdings += m.holdings;
      r.skipped += m.skipped;
    }
    return d;
  });
  return {
    ...r,
    message: `Added ${r.added} transaction${r.added === 1 ? '' : 's'}, ${r.holdings} holding${r.holdings === 1 ? '' : 's'} (${r.skipped} already there)`,
  };
}

// Parses an activity statement, keeps the original under uploads/<date>-<name> and merges it. Anything else is refused and not kept.
export async function importStatement(bytes: Buffer, name: string, now = Date.now()) {
  const file = `${ymd(now)}-${safeName(name)}`;
  const imp = parseActivityStatement(bytes.toString('utf8'), file);
  if (!imp) throw new BadRequest(NOT_STATEMENT);
  const uploads = path.join(financeDir(), 'uploads');
  await mkdir(uploads, { recursive: true });
  await writeFile(path.join(uploads, file), bytes);
  return saveImports([imp], now);
}

export async function uploadStatement(req: Body, name: string) {
  return importStatement(await readBytes(req, MAX_FILE, TOO_BIG), name);
}

// The tool's import: a statement file path on this Mac or the file text.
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

// Rows the agent tool adds; a bad row refuses the whole call.
export async function addRows(kind: unknown, rows: unknown, now = Date.now()) {
  if (kind !== 'transactions' && kind !== 'holdings') throw new BadRequest('kind must be transactions or holdings');
  const clean = cleanRows(kind as RowKind, rows, ymd(now));
  if ('error' in clean) throw new BadRequest(clean.error);
  return saveImports(clean.imports, now);
}

// A failed sync keeps the data and records the error on the account.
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

// The mini's server when this Mac has no hub (the laptop), else '' and the data is kept here.
export function financeRemote(hub = hubBase(), financeUrl = loadSettings().financeUrl) {
  const host = new URL(hub).hostname;
  if (['localhost', '127.0.0.1', '[::1]'].includes(host)) return '';
  return (financeUrl || `http://${host}:7777`).replace(/\/+$/, '');
}

// The data for the agent tool: from the store on the mini, through the mini's server on the laptop.
export async function readFinance(remote = financeRemote()): Promise<FinanceData> {
  return remote ? readMini(remote, '/api/finance') : financeData();
}

// A GET on the mini's finance routes; its error message is thrown.
export async function readMini<T>(remote: string, pathAndQuery: string): Promise<T> {
  const url = `${remote}${pathAndQuery}`;
  const r = await forwardFinance(remote, new Request(url), new URL(url));
  const v = JSON.parse(r.text);
  if (r.status !== 200 || v.error) throw new Error(v.error ?? `Mini answered HTTP ${r.status}`);
  return v;
}

// The agent tool's adds: into the store on the mini, through the mini's import and rows routes on the laptop.
export async function writeFinance(
  route: 'import' | 'rows',
  body: Record<string, unknown>,
  remote = financeRemote(),
): Promise<ImportResult> {
  if (!remote) return route === 'import' ? importFile(body) : addRows(body.kind, body.rows);
  return postMini(remote, `/api/finance/${route}`, body);
}

// A JSON POST on the mini's finance routes; its error message is thrown.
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

// Passes a finance request through to the mini, body included, and answers with its JSON.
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
