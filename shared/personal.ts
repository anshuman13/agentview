// Personal money snapshot (payslips, cash, mortgage, budget, pension, net worth), kept by the server on the mini in
// ~/.agentview/finance/personal.json. Android mirrors the logic in PersonalLogic.kt. Amounts are NOK; missing values are null.

export type Extra = { label: string; amount: number | null };

// month is YYYY-MM, payDate YYYY-MM-DD. edited: changed by hand, so a re-import keeps it.
export type Payslip = {
  month: string;
  payDate: string | null;
  gross: number | null;
  tax: number | null;
  net: number | null;
  base: number | null;
  extras: Extra[];
  source: string;
  edited: boolean;
};

export type AnnualStatement = {
  year: number;
  base: number | null;
  holidayPay: number | null;
  overtime: number | null;
  hourly: number | null;
  tax: number | null;
  source: string;
};

export type CashAccount = { id: string; name: string; bank: string; balance: number; asOf: string };

export type Mortgage = {
  propertyValue: number | null;
  valueAsOf: string | null;
  balance: number | null;
  ratePct: number | null;
  termYears: number | null;
  asOf: string | null;
};

export type BudgetLine = { id: string; name: string; amount: number };

// income null: use the default from the last payslips.
export type Budget = { income: number | null; lines: BudgetLine[] };

export type Pension = { ratePct: number | null; balance: number | null; asOf: string | null };

export type NetWorthSnapshot = { day: string; cash: number; investments: number; equity: number; pension: number; total: number };

export type PersonalData = {
  payslips: Payslip[];
  annual: AnnualStatement[];
  cash: CashAccount[];
  mortgage: Mortgage;
  budget: Budget;
  pension: Pension;
  snapshots: NetWorthSnapshot[];
};

export const emptyPersonal = (): PersonalData => ({
  payslips: [],
  annual: [],
  cash: [],
  mortgage: { propertyValue: null, valueAsOf: null, balance: null, ratePct: null, termYears: null, asOf: null },
  budget: { income: null, lines: [] },
  pension: { ratePct: null, balance: null, asOf: null },
  snapshots: [],
});

// Norwegian amounts: "1 234,56", "-1 234,56", "1.234,56", "1234", with normal, non-breaking or thin spaces and a
// Unicode minus. Null when the text is not one amount.
export const parseNok = (text: string | null | undefined): number | null => {
  let t = (text ?? '').replace(/[\s   ]+/g, ' ').trim().replace(/^[−–]/, '-');
  if (t.endsWith('-') && !t.startsWith('-')) t = '-' + t.slice(0, -1).trim();
  if (!/^-?\d{1,3}([ .]\d{3})*(,\d+)?$|^-?\d+(,\d+)?$/.test(t)) return null;
  const n = Number(t.replace(/[ .]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
