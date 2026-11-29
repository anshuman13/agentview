import { z } from 'zod';
import { readFinance, writeFinance } from '../../integrations/finance.js';
import { openNow, readInstrument, readSearch, readWorld } from '../../integrations/financeSync.js';
import { readMarket, readStock } from '../../integrations/market.js';
import { historyText, keyNumbers, marketText, namedHoldings, stockText, watchRows, watchText, WATCH_SORTS } from '../../../../shared/market.js';
import { filterTxns, financeText, holdingLine, holdingRows, TXN_TYPES, txnLine } from '../../../../shared/finance.js';
import { errText } from '../../../../shared/util.js';
import { worldText } from '../../../../shared/world.js';
import { defineTool } from './tool.js';

export const FINANCE_RULES = "To read the user's Interactive Brokers portfolio (accounts, holdings, transactions, dividends and fees in NOK) or add statement rows to it, or its watchlist, one stock's numbers, earnings recap and options, daily closes and market numbers (VIX term structure, SPY, QQQ), the Markets page (world indexes, biggest companies, movers, sectors, FX, rates, commodities), a search of any IB stock or index and its daily closes, use mcp__agentview__finance. AgentView never places, drafts or changes an order.";

const ACTIONS = ['summary', 'holdings', 'transactions', 'import', 'add_transactions', 'set_holdings', 'watchlist', 'stock', 'history', 'market', 'markets', 'search'] as const;
const MAX_TXNS = 200;

// The stock action's text; on the laptop both reads go through the mini.
export async function stockReply(symbol: string, remote?: string) {
  const [s, data] = await Promise.all([readStock(symbol, remote), readFinance(remote).catch(() => null)]);
  return stockText(s.entry, keyNumbers(symbol, s.quote, data ? holdingRows(data) : [], s.options), s.earnings, s.options);
}

export function searchText(q: string, hits: Awaited<ReturnType<typeof readSearch>>) {
  if (!hits.length) return `IB found nothing for ${q}.`;
  return [`IB contracts for ${q}:`, ...hits.map((h) => `- ${h.symbol}: conid ${h.conid}, ${h.secType}${h.exchange ? ` on ${h.exchange}` : ''}${h.name ? `, ${h.name}` : ''}`)].join('\n');
}

const NOT_KNOWN = /is not on (the watchlist|Markets)/;

// Closes for a watchlist symbol, a Markets or opened key, or any IB contract by conid (opened first when new).
async function historyReply(a: { symbol?: string; conid?: number; exchange?: string; secType?: string; currency?: string; from?: string; to?: string }) {
  const symbol = a.symbol?.trim().toUpperCase();
  let key = symbol;
  if (a.conid != null) key = (await openNow({ conid: a.conid, symbol, exchange: a.exchange, secType: a.secType, currency: a.currency })).key;
  else {
    if (!symbol) return 'Give a symbol, a Markets key or a conid';
    try {
      return historyText(symbol, (await readStock(symbol)).bars, a.from, a.to);
    } catch (err) {
      if (!NOT_KNOWN.test(errText(err))) throw err;
    }
  }
  try {
    const v = await readInstrument(key!);
    if (!v.bars.length && v.status === 'unavailable') return `No data from IB for ${key} (${v.reason}).`;
    const via = v.row?.via ? ` (closes of ${v.row.via})` : '';
    return historyText(`${key}${via}`, v.bars, a.from, a.to);
  } catch (err) {
    if (NOT_KNOWN.test(errText(err))) return `${key} is not on the watchlist, Markets or opened. Search for it and pass its conid.`;
    throw err;
  }
}

export const financeTool = defineTool({
  name: 'finance',
  description: "Read the user's portfolio stored in AgentView, in NOK. summary gives the total, accounts with last update, currency split, holdings, dividends and fees per year and the transaction range. holdings lists the current holdings, optionally for one account. transactions lists transactions newest first, filtered by account, type, from and to (YYYY-MM-DD, inclusive), at most limit rows (default 50, up to 200). import adds an IB activity statement CSV, from path (a file on the Mac that holds the data) or text with name. add_transactions and set_holdings add rows, for example from a statement PDF or the IB connector; repeating an add creates no duplicates, and a bad row refuses the whole call. watchlist lists the watchlist with price, day and YTD change and distance from the 52-week high, sorted by sort. stock gives one watchlist symbol's listing, key numbers, held position, newest earnings recap or preview and options snapshot (expiry, strike, bid, ask, IV, delta, theta, break-even). history gives daily closes, oldest first, optionally from and to, at most the newest 600: for a watchlist symbol or a Markets key (symbol), or for any IB contract by conid with the symbol, exchange, secType and currency of its search row; a new conid is opened on Markets and its history loaded first, which takes up to 2 minutes. market gives the VIX term structure with the stress note, SPY and QQQ. markets gives the Markets page: macro (FX, rates, oil, gold, bitcoin, VIX), indexes by region, the biggest companies by market cap, movers and US sectors with day, 1M, YTD and 1Y change, each with when it was synced and what IB has no data for. search finds IB stocks and indexes for query and lists their conids; it takes up to 2 minutes.",
  schema: {
    action: z.enum(ACTIONS),
    account: z.string().optional().describe('Account id, such as U1234567'),
    type: z.enum(TXN_TYPES).optional().describe('transactions only'),
    symbol: z.string().optional().describe('stock and history, such as NVDA, or a Markets key such as ROG.EBS'),
    conid: z.number().int().positive().optional().describe('history only: an IB contract id from search'),
    exchange: z.string().optional().describe('history with conid: the search row\'s exchange'),
    secType: z.string().optional().describe('history with conid: the search row\'s secType, such as STK or IND'),
    currency: z.string().optional().describe('history with conid: the trading currency, if known'),
    query: z.string().optional().describe('search only: a symbol or company name'),
    sort: z.enum(WATCH_SORTS).optional().describe('watchlist only, default symbol'),
    from: z.string().optional().describe('transactions and history: YYYY-MM-DD'),
    to: z.string().optional().describe('transactions and history: YYYY-MM-DD'),
    limit: z.number().int().min(1).max(MAX_TXNS).optional().describe('transactions only, default 50'),
    path: z.string().optional().describe('import only: statement CSV path'),
    text: z.string().optional().describe('import only: statement CSV text'),
    name: z.string().optional().describe('import only: file name for text'),
    rows: z.array(z.record(z.string(), z.unknown())).optional().describe('add_transactions: account, date, type, symbol or name, quantity, price, amount, fee, currency, optional nokRate. set_holdings: account, date, symbol or name, quantity, price or value, cost, currency, optional nokRate'),
  },
  async handler(args) {
    if (args.action === 'import' || args.action === 'add_transactions' || args.action === 'set_holdings') {
      try {
        const r = args.action === 'import'
          ? await writeFinance('import', { path: args.path, text: args.text, name: args.name })
          : await writeFinance('rows', { kind: args.action === 'add_transactions' ? 'transactions' : 'holdings', rows: args.rows ?? [] });
        return r.message;
      } catch (err) {
        return errText(err);
      }
    }
    if (args.action === 'markets' || args.action === 'search') {
      try {
        if (args.action === 'markets') return worldText(await readWorld());
        const q = args.query?.trim();
        if (!q) return 'Give a query';
        return searchText(q, await readSearch(q));
      } catch (err) {
        return errText(err);
      }
    }
    if (args.action === 'watchlist' || args.action === 'stock' || args.action === 'history' || args.action === 'market') {
      try {
        if (args.action === 'history') return await historyReply(args);
        if (args.action === 'stock') {
          const symbol = args.symbol?.trim().toUpperCase();
          if (!symbol) return 'Give a symbol';
          return await stockReply(symbol);
        }
        const m = await readMarket();
        return args.action === 'market' ? marketText(m, m.closes) : watchText(watchRows(m, args.sort ?? 'symbol'));
      } catch (err) {
        return errText(err);
      }
    }
    let data;
    try {
      const [raw, market] = await Promise.all([readFinance(), readMarket().catch(() => null)]);
      data = namedHoldings(raw, market?.watchlist ?? []);
    } catch (err) {
      return errText(err);
    }
    if (args.action === 'summary') return financeText(data, Date.now());
    if (args.account && !data.accounts.some((a) => a.id === args.account)) return `No account ${args.account}. Accounts: ${data.accounts.map((a) => a.id).join(', ') || 'none'}.`;
    if (args.action === 'holdings') {
      const rows = holdingRows(data).filter((r) => !args.account || r.accountId === args.account);
      return rows.length ? rows.map(holdingLine).join('\n') : 'No holdings.';
    }
    const txns = filterTxns(data.txns, { account: args.account, type: args.type, from: args.from, to: args.to });
    if (!txns.length) return 'No transactions.';
    const shown = txns.slice(0, args.limit ?? 50);
    const head = shown.length < txns.length ? `${shown.length} of ${txns.length} transactions, newest first:` : `${txns.length} transaction${txns.length === 1 ? '' : 's'}, newest first:`;
    return [head, ...shown.map(txnLine)].join('\n');
  },
});
