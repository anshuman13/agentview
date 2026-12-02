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

export const NOT_PAYSLIP = 'Not an SD Worx payslip';

const AMOUNT = /-?\d{1,3}(?:[  ]\d{3})*,\d{2}/g;
const amounts = (line: string | undefined): number[] => (line?.match(AMOUNT) ?? []).map(a => parseNok(a)!);
const baseName = (file: string) => file.split(/[\\/]/).pop() ?? file;

// SD Worx payslip text, one PDF text item per line. Gross is the period amount on the Bruto line, net the first amount
// after "hittil i år" on the Netto utbetalt line, tax the second amount under the last Forskuddstrekk label (the first is
// the tax base), base the period amount under the first Tab. line (Fastlønn). Holiday pay is paid in the month titled
// "Lønn <month> <year> - Feriepenger", as the first positive amount after the negative Tab. line (Trekk ferie).
export const parsePayslip = (text: string, file: string): Payslip | null => {
  const lines = text.split('\n').map(l => l.trim());
  const bruto = lines.find(l => l.startsWith('Bruto '));
  const netLine = lines.find(l => l.startsWith('Netto utbetalt'));
  if (!bruto || !netLine) return null;
  const name = baseName(file);
  const period = lines[lines.indexOf('Periode') + 1]?.match(/^(\d{1,2})\/(\d{4})$/);
  const month = name.match(/^(\d{4}-\d{2})\./)?.[1] ?? (period ? `${period[2]}-${period[1].padStart(2, '0')}` : null);
  if (!month) return null;
  const date = lines.find(l => /^\d{1,2}\.\d{1,2}\.\d{4}$/.test(l));
  const taxAt = lines.lastIndexOf('Forskuddstrekk');
  const taxLines = taxAt < 0 ? [] : lines.slice(taxAt + 1).filter(l => amounts(l).length > 0);
  const tax = taxLines.length > 1 ? amounts(taxLines[1])[0] : null;
  const tab = lines.findIndex(l => l.startsWith('Tab.'));
  const trekk = lines.findIndex(l => /^Tab\. -/.test(l));
  const holiday = lines.some(l => /^Lønn .* - Feriepenger$/.test(l)) && trekk >= 0
    ? lines.slice(trekk + 1, lines.indexOf(bruto)).flatMap(amounts).find(a => a > 0) ?? null
    : undefined;
  return {
    month,
    payDate: date ? date.split('.').reverse().map(p => p.padStart(2, '0')).join('-') : null,
    gross: amounts(bruto)[0] ?? null,
    tax: tax === null ? null : Math.abs(tax),
    net: amounts(netLine.split('hittil i år')[1])[0] ?? null,
    base: tab < 0 ? null : amounts(lines[tab + 1])[0] ?? null,
    extras: holiday === undefined ? [] : [{ label: 'Holiday pay', amount: holiday }],
    source: name,
    edited: false,
  };
};

// "Fastlønn 600 000 Ja" or "Overtidsgodtgjørelse 4 000 12 Ja": the amount is whole kroner in groups of three, any
// group after it is the count column.
const annualAmount = (lines: string[], label: RegExp): number | null => {
  for (const line of lines) {
    const m = line.match(label);
    if (!m) continue;
    const amount = line.slice(m[0].length).trim().match(/^-?\d{1,3}(?: \d{3})*(?=\s|$)/);
    if (amount) return parseNok(amount[0]);
  }
  return null;
};

export const parseAnnual = (text: string, file: string): AnnualStatement | null => {
  const lines = text.split('\n').map(l => l.trim());
  const head = lines.indexOf('Sammenstilling inntekt for');
  if (head < 0) return null;
  const name = baseName(file);
  const year = Number(name.match(/^annual-(\d{4})\./)?.[1] ?? lines[head + 1]);
  if (!Number.isInteger(year) || year < 1900) return null;
  return {
    year,
    base: annualAmount(lines, /^Fastlønn\b/),
    holidayPay: annualAmount(lines, /^Feriepenger\b/),
    overtime: annualAmount(lines, /^Overtidsgodtgjørelse\b/),
    hourly: annualAmount(lines, /^Timelønn\b/),
    tax: annualAmount(lines, /^(Ordinært forskuddstrekk|Forskuddstrekk)\b/),
    source: name,
  };
};

export type PayslipMerge = { payslips: Payslip[]; added: number; replaced: number; skipped: number };

// A re-imported month replaces the stored one unless that was edited by hand. Result is sorted by month, oldest first.
export const mergePayslips = (stored: Payslip[], incoming: Payslip[]): PayslipMerge => {
  const byMonth = new Map(stored.map(p => [p.month, p]));
  let added = 0, replaced = 0, skipped = 0;
  for (const p of incoming) {
    const old = byMonth.get(p.month);
    if (old?.edited) { skipped++; continue; }
    if (old) replaced++; else added++;
    byMonth.set(p.month, p);
  }
  const payslips = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  return { payslips, added, replaced, skipped };
};

export type IncomeTotal = { year: number; gross: number | null; tax: number | null; net: number | null; months: number; fromPayslips: boolean };

const sum = (values: (number | null)[]): number | null => {
  const known = values.filter((v): v is number => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};

const monthsTotal = (year: number, slips: Payslip[]): IncomeTotal => ({
  year,
  gross: sum(slips.map(p => p.gross)),
  tax: sum(slips.map(p => p.tax)),
  net: sum(slips.map(p => p.net)),
  months: slips.length,
  fromPayslips: true,
});

// ytd sums this year's payslips. Each year in years comes from its annual statement when there is one (gross is the sum
// of its pay lines, tax its tax line, net still the payslips' sum), else from the months. years is newest first.
export const incomeTotals = (data: Pick<PersonalData, 'payslips' | 'annual'>, year: number): { ytd: IncomeTotal; years: IncomeTotal[] } => {
  const slipsOf = (y: number) => data.payslips.filter(p => p.month.startsWith(`${y}-`));
  const all = new Set([...data.payslips.map(p => Number(p.month.slice(0, 4))), ...data.annual.map(a => a.year)]);
  const years = [...all].sort((a, b) => b - a).map(y => {
    const months = monthsTotal(y, slipsOf(y));
    const a = data.annual.find(s => s.year === y);
    if (!a) return months;
    return { ...months, gross: sum([a.base, a.holidayPay, a.overtime, a.hourly]), tax: a.tax ?? months.tax, fromPayslips: false };
  });
  return { ytd: monthsTotal(year, slipsOf(year)), years };
};

const round1 = (n: number) => Math.round(n * 10) / 10;

export type MortgageSplit = { payment: number | null; interest: number | null; principal: number | null; ltvPct: number | null; equity: number | null };

// Monthly annuity payment on the balance over the remaining term, this month's interest (balance x rate / 12) and the
// principal part, in whole kroner. Loan to value is a percent with one decimal.
export const mortgageSplit = (m: Mortgage): MortgageSplit => {
  const { balance, ratePct, termYears, propertyValue } = m;
  let payment: number | null = null, interest: number | null = null;
  if (balance !== null && ratePct !== null) interest = balance * ratePct / 100 / 12;
  if (balance !== null && ratePct !== null && termYears !== null && termYears > 0) {
    const r = ratePct / 100 / 12, n = termYears * 12;
    payment = r === 0 ? balance / n : balance * r / (1 - Math.pow(1 + r, -n));
  }
  return {
    payment: payment === null ? null : Math.round(payment),
    interest: interest === null ? null : Math.round(interest),
    principal: payment === null || interest === null ? null : Math.round(payment) - Math.round(interest),
    ltvPct: balance !== null && propertyValue ? round1(balance / propertyValue * 100) : null,
    equity: balance !== null && propertyValue !== null ? propertyValue - balance : null,
  };
};

const hasHolidayPay = (p: Payslip) => p.extras.some(e => e.label === 'Holiday pay');

export type BudgetSummary = {
  defaultIncome: number | null;
  income: number | null;
  lines: BudgetLine[];
  outgoings: number;
  surplus: number | null;
  savingsRatePct: number | null;
};

export const MORTGAGE_LINE_ID = 'mortgage';

// Income is the stored figure, else the average net of the last three payslips without holiday pay. lines are the
// stored lines plus a computed Mortgage line when the payment is known.
export const budgetSummary = (data: Pick<PersonalData, 'payslips' | 'budget' | 'mortgage'>): BudgetSummary => {
  const recent = [...data.payslips].sort((a, b) => b.month.localeCompare(a.month))
    .filter(p => !hasHolidayPay(p) && p.net !== null).slice(0, 3);
  const defaultIncome = recent.length ? Math.round(recent.reduce((s, p) => s + p.net!, 0) / recent.length) : null;
  const income = data.budget.income ?? defaultIncome;
  const payment = mortgageSplit(data.mortgage).payment;
  const lines = payment === null ? data.budget.lines : [...data.budget.lines, { id: MORTGAGE_LINE_ID, name: 'Mortgage', amount: payment }];
  const outgoings = lines.reduce((s, l) => s + l.amount, 0);
  const surplus = income === null ? null : income - outgoings;
  return { defaultIncome, income, lines, outgoings, surplus, savingsRatePct: surplus !== null && income ? round1(surplus / income * 100) : null };
};

export type CashSummary = { total: number; outgoings: number; monthsCovered: number | null };

// Months covered is total cash over monthly outgoings including the mortgage payment, one decimal; null with none.
export const cashSummary = (data: Pick<PersonalData, 'payslips' | 'budget' | 'mortgage' | 'cash'>): CashSummary => {
  const total = data.cash.reduce((s, a) => s + a.balance, 0);
  const { outgoings } = budgetSummary(data);
  return { total, outgoings, monthsCovered: outgoings > 0 ? round1(total / outgoings) : null };
};
