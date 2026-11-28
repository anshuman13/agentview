// Interactive Brokers portfolio data, kept by the server on the mini in ~/.agentview/finance. Android mirrors the view logic in FinanceLogic.kt.

export const TXN_TYPES = ['buy', 'sell', 'dividend', 'fee', 'interest', 'deposit', 'withdrawal', 'tax', 'other'] as const;
export type TxnType = (typeof TXN_TYPES)[number];

// source: 'IB sync', the statement file name, or 'Claude' for rows the agent tool added. lastError: the last failed sync, kept with the old data.
export type Account = { id: string; name: string; baseCurrency: string; updatedAt: number; source: string; lastError?: { message: string; at: number } };

// day is YYYY-MM-DD. Local amounts are in currency; valueNok is null when no NOK value is known.
export type Holding = {
  accountId: string;
  symbol: string;
  name: string;
  currency: string;
  quantity: number;
  costLocal: number;
  valueLocal: number;
  valueNok: number | null;
  day: string;
};

// key: IB's trade or transaction id, else a hash of the row (txnKey). date is YYYY-MM-DD.
export type Txn = {
  key: string;
  accountId: string;
  date: string;
  type: TxnType;
  symbol: string;
  name: string;
  quantity: number;
  price: number;
  amount: number;
  fee: number;
  currency: string;
  amountNok: number | null;
  source: string;
};

export type Snapshot = { accountId: string; day: string; valueNok: number };

export type FinanceData = { accounts: Account[]; holdings: Holding[]; txns: Txn[]; snapshots: Snapshot[] };

export const emptyFinance = (): FinanceData => ({ accounts: [], holdings: [], txns: [], snapshots: [] });
