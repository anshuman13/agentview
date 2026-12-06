import { z } from 'zod';
import { readFinance, writeFinance } from '../../integrations/finance.js';
import { addPayslips, readPersonal, writePersonal } from '../../integrations/personal.js';
import { openNow, readInstrument, readSearch, readWorld } from '../../integrations/financeSync.js';
import { readMarket, readStock } from '../../integrations/market.js';
import {
  historyText,
  keyNumbers,
  marketText,
  namedHoldings,
  stockText,
  watchRows,
  watchText,
  WATCH_SORTS,
} from '../../../../shared/finance/market.js';
import {
  filterTxns,
  financeText,
  holdingLine,
  holdingRows,
  TXN_TYPES,
  txnLine,
} from '../../../../shared/finance/finance.js';
import { personalText, type PersonalChange, type PersonalSection } from '../../../../shared/finance/personal.js';
import { errText } from '../../../../shared/util.js';
import { worldText } from '../../../../shared/finance/world.js';
import { defineTool } from './tool.js';

export const FINANCE_RULES =
  "To read the user's Interactive Brokers portfolio (accounts, holdings, transactions, dividends and fees in NOK) or add statement rows to it, or its watchlist, one stock's numbers, earnings recap and options, daily closes and market numbers (VIX term structure, SPY, QQQ), the Markets page (world indexes, biggest companies, movers, sectors, FX, rates, commodities), a search of any IB stock or index and its daily closes, or the user's own finances (income from payslips, cash, mortgage, budget, pension, net worth) and changes to them, use mcp__agentview__finance. AgentView never places, drafts or changes an order.";

const ACTIONS = [
  'summary',
  'holdings',
  'transactions',
  'import',
  'add_transactions',
  'set_holdings',
  'watchlist',
  'stock',
  'history',
  'market',
  'markets',
  'search',
  'personal',
  'set_cash',
  'set_mortgage',
  'set_budget',
  'set_pension',
  'import_payslips',
] as const;

const PERSONAL_WRITES = {
  set_cash: ['cash', ['name', 'bank', 'balance', 'add', 'remove', 'asOf']],
  set_mortgage: ['mortgage', ['propertyValue', 'valueAsOf', 'balance', 'ratePct', 'termYears', 'asOf']],
  set_budget: ['budget', ['income', 'lines']],
  set_pension: ['pension', ['ratePct', 'balance', 'asOf']],
} as const;

// The user's own finances: the snapshot, one change answered with its section and the new net worth, or a payslip import.
async function personalReply(args: Record<string, unknown> & { action: string; path?: string; password?: string }) {
  const year = new Date().getFullYear();
  if (args.action === 'personal') {
    const { data, investments } = await readPersonal();
    return personalText(data, investments, year);
  }
  if (args.action === 'import_payslips') {
    const r = await addPayslips({ path: args.path, password: args.password });
    const { data, investments } = await readPersonal();
    const head = `Imported payslips: ${r.added} added, ${r.replaced} replaced, ${r.skipped} kept as edited by hand, ${r.annual} annual statements${r.refused.length ? `; not payslips: ${r.refused.join(', ')}` : ''}.`;
    return [head, personalText(data, investments, year, ['income', 'worth'])].join('\n');
  }
  const [kind, keys] = PERSONAL_WRITES[args.action as keyof typeof PERSONAL_WRITES];
  const change = Object.fromEntries([
    ['kind', kind],
    ...keys.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]),
  ]) as PersonalChange;
  const r = await writePersonal(change);
  return personalText(r.data, r.netWorth.investments, year, [kind as PersonalSection, 'worth']);
}
const MAX_TXNS = 200;

// The stock action's text; on the laptop both reads go through the mini.
export async function stockReply(symbol: string, remote?: string) {
  const [s, data] = await Promise.all([readStock(symbol, remote), readFinance(remote).catch(() => null)]);
  return stockText(
    s.entry,
    keyNumbers(symbol, s.quote, data ? holdingRows(data) : [], s.options),
    s.earnings,
    s.options,
  );
}

export function searchText(q: string, hits: Awaited<ReturnType<typeof readSearch>>) {
  if (!hits.length) return `IB found nothing for ${q}.`;
  return [
    `IB contracts for ${q}:`,
    ...hits.map(
      (h) =>
        `- ${h.symbol}: conid ${h.conid}, ${h.secType}${h.exchange ? ` on ${h.exchange}` : ''}${h.name ? `, ${h.name}` : ''}`,
    ),
  ].join('\n');
}

const NOT_KNOWN = /is not on (the watchlist|Markets)/;

// Closes for a watchlist symbol, a Markets or opened key, or any IB contract by conid (opened first when new).
async function historyReply(a: {
  symbol?: string;
  conid?: number;
  exchange?: string;
  secType?: string;
  currency?: string;
  from?: string;
  to?: string;
}) {
  const symbol = a.symbol?.trim().toUpperCase();
  let key: string;
  if (a.conid != null)
    key = (await openNow({ conid: a.conid, symbol, exchange: a.exchange, secType: a.secType, currency: a.currency }))
      .key;
  else {
    if (!symbol) return 'Give a symbol, a Markets key or a conid';
    key = symbol;
    try {
      return historyText(symbol, (await readStock(symbol)).bars, a.from, a.to);
    } catch (err) {
      if (!NOT_KNOWN.test(errText(err))) throw err;
    }
  }
  try {
    const v = await readInstrument(key);
    if (!v.bars.length && v.status === 'unavailable') return `No data from IB for ${key} (${v.reason}).`;
    const via = v.row?.via ? ` (closes of ${v.row.via})` : '';
    return historyText(`${key}${via}`, v.bars, a.from, a.to);
  } catch (err) {
    if (NOT_KNOWN.test(errText(err)))
      return `${key} is not on the watchlist, Markets or opened. Search for it and pass its conid.`;
    throw err;
  }
}

const SCHEMA = {
  action: z.enum(ACTIONS),
  account: z.string().optional().describe('Account id, such as U1234567'),
  type: z.enum(TXN_TYPES).optional().describe('transactions only'),
  symbol: z.string().optional().describe('stock and history, such as NVDA, or a Markets key such as ROG.EBS'),
  conid: z.number().int().positive().optional().describe('history only: an IB contract id from search'),
  exchange: z.string().optional().describe("history with conid: the search row's exchange"),
  secType: z.string().optional().describe("history with conid: the search row's secType, such as STK or IND"),
  currency: z.string().optional().describe('history with conid: the trading currency, if known'),
  query: z.string().optional().describe('search only: a symbol or company name'),
  sort: z.enum(WATCH_SORTS).optional().describe('watchlist only, default symbol'),
  from: z.string().optional().describe('transactions and history: YYYY-MM-DD'),
  to: z.string().optional().describe('transactions and history: YYYY-MM-DD'),
  limit: z.number().int().min(1).max(MAX_TXNS).optional().describe('transactions only, default 50'),
  path: z.string().optional().describe('import: statement CSV path; import_payslips: payslip file or folder'),
  text: z.string().optional().describe('import only: statement CSV text'),
  name: z.string().optional().describe('import: file name for text; set_cash: the account name'),
  bank: z.string().optional().describe('set_cash: the bank'),
  balance: z
    .number()
    .nullable()
    .optional()
    .describe('set_cash: the new balance; set_mortgage: the loan left; set_pension: the pension balance'),
  add: z.number().optional().describe('set_cash: amount to add to the balance, negative to take off'),
  remove: z.boolean().optional().describe('set_cash: delete the account'),
  asOf: z
    .string()
    .nullable()
    .optional()
    .describe('set_cash, set_mortgage, set_pension: date of the balance, YYYY-MM-DD'),
  propertyValue: z.number().nullable().optional().describe('set_mortgage: the home value'),
  valueAsOf: z.string().nullable().optional().describe('set_mortgage: date of the home value, YYYY-MM-DD'),
  ratePct: z
    .number()
    .nullable()
    .optional()
    .describe('set_mortgage: interest rate in percent; set_pension: employer rate in percent'),
  termYears: z.number().nullable().optional().describe('set_mortgage: years left'),
  income: z
    .number()
    .nullable()
    .optional()
    .describe('set_budget: monthly income; null uses the average of recent payslips'),
  lines: z
    .array(z.object({ id: z.string().optional(), name: z.string(), amount: z.number() }))
    .optional()
    .describe('set_budget: every monthly outgoing, replacing the old lines'),
  password: z.string().optional().describe('import_payslips: the PDF password, used once and not kept'),
  rows: z
    .array(z.record(z.string(), z.unknown()))
    .optional()
    .describe(
      'add_transactions: account, date, type, symbol or name, quantity, price, amount, fee, currency, optional nokRate. set_holdings: account, date, symbol or name, quantity, price or value, cost, currency, optional nokRate',
    ),
};

type Args = z.infer<z.ZodObject<typeof SCHEMA>>;
type Reply = (a: Args) => Promise<string>;

async function portfolio() {
  const [raw, market] = await Promise.all([readFinance(), readMarket().catch(() => null)]);
  return namedHoldings(raw, market?.watchlist ?? []);
}

const noAccount = (data: Awaited<ReturnType<typeof portfolio>>, account?: string) =>
  account && !data.accounts.some((a) => a.id === account)
    ? `No account ${account}. Accounts: ${data.accounts.map((a) => a.id).join(', ') || 'none'}.`
    : null;

const holdingsReply: Reply = async (a) => {
  const data = await portfolio();
  const missing = noAccount(data, a.account);
  if (missing) return missing;
  const rows = holdingRows(data).filter((r) => !a.account || r.accountId === a.account);
  return rows.length ? rows.map(holdingLine).join('\n') : 'No holdings.';
};

const transactionsReply: Reply = async (a) => {
  const data = await portfolio();
  const missing = noAccount(data, a.account);
  if (missing) return missing;
  const txns = filterTxns(data.txns, { account: a.account, type: a.type, from: a.from, to: a.to });
  if (!txns.length) return 'No transactions.';
  const shown = txns.slice(0, a.limit ?? 50);
  const head =
    shown.length < txns.length
      ? `${shown.length} of ${txns.length} transactions, newest first:`
      : `${txns.length} transaction${txns.length === 1 ? '' : 's'}, newest first:`;
  return [head, ...shown.map(txnLine)].join('\n');
};

const rowsReply =
  (kind: 'transactions' | 'holdings'): Reply =>
  async (a) =>
    (await writeFinance('rows', { kind, rows: a.rows ?? [] })).message;

const REPLIES: Record<Args['action'], Reply> = {
  summary: async () => financeText(await portfolio(), Date.now()),
  holdings: holdingsReply,
  transactions: transactionsReply,
  import: async (a) => (await writeFinance('import', { path: a.path, text: a.text, name: a.name })).message,
  add_transactions: rowsReply('transactions'),
  set_holdings: rowsReply('holdings'),
  watchlist: async (a) => watchText(watchRows(await readMarket(), a.sort ?? 'symbol')),
  stock: async (a) => {
    const symbol = a.symbol?.trim().toUpperCase();
    return symbol ? stockReply(symbol) : 'Give a symbol';
  },
  history: historyReply,
  market: async () => {
    const m = await readMarket();
    return marketText(m, m.closes);
  },
  markets: async () => worldText(await readWorld()),
  search: async (a) => {
    const q = a.query?.trim();
    return q ? searchText(q, await readSearch(q)) : 'Give a query';
  },
  personal: personalReply,
  set_cash: personalReply,
  set_mortgage: personalReply,
  set_budget: personalReply,
  set_pension: personalReply,
  import_payslips: personalReply,
};

export const financeTool = defineTool({
  name: 'finance',
  description:
    "Read the user's portfolio stored in AgentView, in NOK. summary gives the total, accounts with last update, currency split, holdings, dividends and fees per year and the transaction range. holdings lists the current holdings, optionally for one account. transactions lists transactions newest first, filtered by account, type, from and to (YYYY-MM-DD, inclusive), at most limit rows (default 50, up to 200). import adds an IB activity statement CSV, from path (a file on the Mac that holds the data) or text with name. add_transactions and set_holdings add rows, for example from a statement PDF or the IB connector; repeating an add creates no duplicates, and a bad row refuses the whole call. watchlist lists the watchlist with price, day and YTD change and distance from the 52-week high, sorted by sort. stock gives one watchlist symbol's listing, key numbers, held position, newest earnings recap or preview and options snapshot (expiry, strike, bid, ask, IV, delta, theta, break-even). history gives daily closes, oldest first, optionally from and to, at most the newest 600: for a watchlist symbol or a Markets key (symbol), or for any IB contract by conid with the symbol, exchange, secType and currency of its search row; a new conid is opened on Markets and its history loaded first, which takes up to 2 minutes. market gives the VIX term structure with the stress note, SPY and QQQ. markets gives the Markets page: macro (FX, rates, oil, gold, bitcoin, VIX), indexes by region, the biggest companies by market cap, movers and US sectors with day, 1M, YTD and 1Y change, each with when it was synced and what IB has no data for. search finds IB stocks and indexes for query and lists their conids; it takes up to 2 minutes. personal gives the user's own finances: income year to date and per year from payslips, cash accounts with months of outgoings covered, mortgage with monthly interest and principal, LTV and equity, budget with surplus and savings rate, pension, net worth and its last snapshots. set_cash adds or updates a cash account by name: balance sets it, add changes it by an amount (\"add 100k to savings\" is name Savings, add 100000), remove deletes it. set_mortgage, set_budget and set_pension change only the fields given; null clears one. import_payslips reads SD Worx payslip and annual statement text files (YYYY-MM.txt, annual-YYYY.txt) from path, a file or folder, default the payslips folder; with password it reads the PDFs instead and the password is not kept. Each write answers with the changed section and the new net worth.",
  schema: SCHEMA,
  async handler(args) {
    try {
      return await REPLIES[args.action](args);
    } catch (err) {
      return errText(err);
    }
  },
});
