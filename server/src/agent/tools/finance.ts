import { z } from 'zod';
import { readFinance } from '../../integrations/finance.js';
import { filterTxns, financeText, holdingLine, holdingRows, TXN_TYPES, txnLine } from '../../../../shared/finance.js';
import { errText } from '../../../../shared/util.js';
import { defineTool } from './tool.js';

export const FINANCE_RULES = "To read the user's Interactive Brokers portfolio (accounts, holdings, transactions, dividends and fees in NOK) or add statement rows to it, use mcp__agentview__finance. AgentView never places, drafts or changes an order.";

const ACTIONS = ['summary', 'holdings', 'transactions'] as const;
const MAX_TXNS = 200;

export const financeTool = defineTool({
  name: 'finance',
  description: "Read the user's portfolio stored in AgentView, in NOK. summary gives the total, accounts with last update, currency split, holdings, dividends and fees per year and the transaction range. holdings lists the current holdings, optionally for one account. transactions lists transactions newest first, filtered by account, type, from and to (YYYY-MM-DD, inclusive), at most limit rows (default 50, up to 200).",
  schema: {
    action: z.enum(ACTIONS),
    account: z.string().optional().describe('Account id, such as U1234567'),
    type: z.enum(TXN_TYPES).optional().describe('transactions only'),
    from: z.string().optional().describe('transactions only: YYYY-MM-DD'),
    to: z.string().optional().describe('transactions only: YYYY-MM-DD'),
    limit: z.number().int().min(1).max(MAX_TXNS).optional().describe('transactions only, default 50'),
  },
  async handler(args) {
    let data;
    try {
      data = await readFinance();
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
