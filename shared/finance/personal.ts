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

export type NetWorthSnapshot = {
  day: string;
  cash: number;
  investments: number;
  equity: number;
  pension: number;
  total: number;
};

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
  let t = (text ?? '')
    .replace(/[\s   ]+/g, ' ')
    .trim()
    .replace(/^[−–]/, '-');
  if (t.endsWith('-') && !t.startsWith('-')) t = `-${t.slice(0, -1).trim()}`;
  if (!/^-?\d{1,3}([ .]\d{3})*(,\d+)?$|^-?\d+(,\d+)?$/.test(t)) return null;
  const n = Number(t.replace(/[ .]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

export const NOT_PAYSLIP = 'Not an SD Worx payslip';

const AMOUNT = /-?\d{1,3}(?:[  ]\d{3})*,\d{2}/g;
const amounts = (line: string | undefined): number[] => (line?.match(AMOUNT) ?? []).map((a) => parseNok(a) ?? 0);
const baseName = (file: string) => file.split(/[\\/]/).pop() ?? file;

// SD Worx payslip text, one PDF text item per line. Gross is the period amount on the Bruto line, net the first amount
// after "hittil i år" on the Netto utbetalt line, tax the second amount under the last Forskuddstrekk label (the first is
// the tax base), base the period amount under the first Tab. line (Fastlønn). Holiday pay is paid in the month titled
// "Lønn <month> <year> - Feriepenger", as the first positive amount after the negative Tab. line (Trekk ferie).
export const parsePayslip = (text: string, file: string): Payslip | null => {
  const lines = text.split('\n').map((l) => l.trim());
  const bruto = lines.find((l) => l.startsWith('Bruto '));
  const netLine = lines.find((l) => l.startsWith('Netto utbetalt'));
  if (!bruto || !netLine) return null;
  const name = baseName(file);
  const period = lines[lines.indexOf('Periode') + 1]?.match(/^(\d{1,2})\/(\d{4})$/);
  const month = name.match(/^(\d{4}-\d{2})\./)?.[1] ?? (period ? `${period[2]}-${period[1].padStart(2, '0')}` : null);
  if (!month) return null;
  const date = lines.find((l) => /^\d{1,2}\.\d{1,2}\.\d{4}$/.test(l));
  const taxAt = lines.lastIndexOf('Forskuddstrekk');
  const taxLines = taxAt < 0 ? [] : lines.slice(taxAt + 1).filter((l) => amounts(l).length > 0);
  const tax = taxLines.length > 1 ? amounts(taxLines[1])[0] : null;
  const tab = lines.findIndex((l) => l.startsWith('Tab.'));
  const trekk = lines.findIndex((l) => /^Tab\. -/.test(l));
  const holiday =
    lines.some((l) => /^Lønn .* - Feriepenger$/.test(l)) && trekk >= 0
      ? (lines
          .slice(trekk + 1, lines.indexOf(bruto))
          .flatMap(amounts)
          .find((a) => a > 0) ?? null)
      : undefined;
  return {
    month,
    payDate: date
      ? date
          .split('.')
          .reverse()
          .map((p) => p.padStart(2, '0'))
          .join('-')
      : null,
    gross: amounts(bruto)[0] ?? null,
    tax: tax === null ? null : Math.abs(tax),
    net: amounts(netLine.split('hittil i år')[1])[0] ?? null,
    base: tab < 0 ? null : (amounts(lines[tab + 1])[0] ?? null),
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
    const amount = line
      .slice(m[0].length)
      .trim()
      .match(/^-?\d{1,3}(?: \d{3})*(?=\s|$)/);
    if (amount) return parseNok(amount[0]);
  }
  return null;
};

export const parseAnnual = (text: string, file: string): AnnualStatement | null => {
  const lines = text.split('\n').map((l) => l.trim());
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
  const byMonth = new Map(stored.map((p) => [p.month, p]));
  let added = 0,
    replaced = 0,
    skipped = 0;
  for (const p of incoming) {
    const old = byMonth.get(p.month);
    if (old?.edited) {
      skipped++;
      continue;
    }
    if (old) replaced++;
    else added++;
    byMonth.set(p.month, p);
  }
  const payslips = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  return { payslips, added, replaced, skipped };
};

// The last count months that have a payslip, oldest first, for the monthly gross and net chart.
export const recentPayslips = (payslips: Payslip[], count = 12): Payslip[] =>
  [...payslips].sort((a, b) => a.month.localeCompare(b.month)).slice(-count);

export const WORTH_RANGES = ['1Y', 'All'] as const;
export type WorthRange = (typeof WORTH_RANGES)[number];

// Net worth snapshots to chart, oldest first: 1Y keeps the last 365 days up to today.
export const worthSeries = (snapshots: NetWorthSnapshot[], range: WorthRange, today: string): NetWorthSnapshot[] => {
  const from =
    range === '1Y' ? new Date(Date.parse(`${today}T00:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10) : '';
  return [...snapshots].filter((s) => s.day >= from && s.day <= today).sort((a, b) => a.day.localeCompare(b.day));
};

export type IncomeTotal = {
  year: number;
  gross: number | null;
  tax: number | null;
  net: number | null;
  months: number;
  fromPayslips: boolean;
};

const sum = (values: (number | null)[]): number | null => {
  const known = values.filter((v): v is number => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};

const monthsTotal = (year: number, slips: Payslip[]): IncomeTotal => ({
  year,
  gross: sum(slips.map((p) => p.gross)),
  tax: sum(slips.map((p) => p.tax)),
  net: sum(slips.map((p) => p.net)),
  months: slips.length,
  fromPayslips: true,
});

// ytd sums this year's payslips. Each year in years comes from its annual statement when there is one (gross is the sum
// of its pay lines, tax its tax line, net still the payslips' sum), else from the months. years is newest first.
export const incomeTotals = (
  data: Pick<PersonalData, 'payslips' | 'annual'>,
  year: number,
): { ytd: IncomeTotal; years: IncomeTotal[] } => {
  const slipsOf = (y: number) => data.payslips.filter((p) => p.month.startsWith(`${y}-`));
  const all = new Set([...data.payslips.map((p) => Number(p.month.slice(0, 4))), ...data.annual.map((a) => a.year)]);
  const years = [...all]
    .sort((a, b) => b - a)
    .map((y) => {
      const months = monthsTotal(y, slipsOf(y));
      const a = data.annual.find((s) => s.year === y);
      if (!a) return months;
      return {
        ...months,
        gross: sum([a.base, a.holidayPay, a.overtime, a.hourly]),
        tax: a.tax ?? months.tax,
        fromPayslips: false,
      };
    });
  return { ytd: monthsTotal(year, slipsOf(year)), years };
};

const round1 = (n: number) => Math.round(n * 10) / 10;

export type MortgageSplit = {
  payment: number | null;
  interest: number | null;
  principal: number | null;
  ltvPct: number | null;
  equity: number | null;
};

// Monthly annuity payment on the balance over the remaining term, this month's interest (balance x rate / 12) and the
// principal part, in whole kroner. Loan to value is a percent with one decimal.
export const mortgageSplit = (m: Mortgage): MortgageSplit => {
  const { balance, ratePct, termYears, propertyValue } = m;
  let payment: number | null = null,
    interest: number | null = null;
  if (balance !== null && ratePct !== null) interest = (balance * ratePct) / 100 / 12;
  if (balance !== null && ratePct !== null && termYears !== null && termYears > 0) {
    const r = ratePct / 100 / 12,
      n = termYears * 12;
    payment = r === 0 ? balance / n : (balance * r) / (1 - (1 + r) ** -n);
  }
  return {
    payment: payment === null ? null : Math.round(payment),
    interest: interest === null ? null : Math.round(interest),
    principal: payment === null || interest === null ? null : Math.round(payment) - Math.round(interest),
    ltvPct: balance !== null && propertyValue ? round1((balance / propertyValue) * 100) : null,
    equity: balance !== null && propertyValue !== null ? propertyValue - balance : null,
  };
};

const hasHolidayPay = (p: Payslip) => p.extras.some((e) => e.label === 'Holiday pay');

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
  const recent = [...data.payslips]
    .sort((a, b) => b.month.localeCompare(a.month))
    .filter((p) => !hasHolidayPay(p) && p.net !== null)
    .slice(0, 3);
  const defaultIncome = recent.length ? Math.round(recent.reduce((s, p) => s + (p.net ?? 0), 0) / recent.length) : null;
  const income = data.budget.income ?? defaultIncome;
  const payment = mortgageSplit(data.mortgage).payment;
  const lines =
    payment === null
      ? data.budget.lines
      : [...data.budget.lines, { id: MORTGAGE_LINE_ID, name: 'Mortgage', amount: payment }];
  const outgoings = lines.reduce((s, l) => s + l.amount, 0);
  const surplus = income === null ? null : income - outgoings;
  return {
    defaultIncome,
    income,
    lines,
    outgoings,
    surplus,
    savingsRatePct: surplus !== null && income ? round1((surplus / income) * 100) : null,
  };
};

export type CashSummary = { total: number; outgoings: number; monthsCovered: number | null };

// Months covered is total cash over monthly outgoings including the mortgage payment, one decimal; null with none.
export const cashSummary = (data: Pick<PersonalData, 'payslips' | 'budget' | 'mortgage' | 'cash'>): CashSummary => {
  const total = data.cash.reduce((s, a) => s + a.balance, 0);
  const { outgoings } = budgetSummary(data);
  return { total, outgoings, monthsCovered: outgoings > 0 ? round1(total / outgoings) : null };
};

export type NetWorth = Omit<NetWorthSnapshot, 'day'>;

// Cash plus investments (the portfolio total in NOK) plus home equity plus pension. A missing part counts as 0.
export const netWorth = (
  data: Pick<PersonalData, 'cash' | 'mortgage' | 'pension'>,
  investments: number | null,
): NetWorth => {
  const cash = data.cash.reduce((s, a) => s + a.balance, 0);
  const equity = mortgageSplit(data.mortgage).equity ?? 0;
  const pension = data.pension.balance ?? 0;
  const inv = investments ?? 0;
  return { cash, investments: inv, equity, pension, total: cash + inv + equity + pension };
};

// At most one snapshot per day: a later one replaces that day's. Sorted oldest first.
export const addSnapshot = (data: PersonalData, day: string, values: NetWorth): PersonalData => ({
  ...data,
  snapshots: [...data.snapshots.filter((s) => s.day !== day), { day, ...values }].sort((a, b) =>
    a.day.localeCompare(b.day),
  ),
});

type Num = number | null;

// One edit from a sheet or the tool. Cash is found by id, else by name (any case); add changes the balance by an amount.
// Fields left out stay as they are; null clears a mortgage, pension or payslip field.
export type PersonalChange =
  | {
      kind: 'cash';
      id?: string;
      name?: string;
      bank?: string;
      balance?: number;
      add?: number;
      asOf?: string;
      remove?: boolean;
    }
  | ({ kind: 'mortgage' } & Partial<Mortgage>)
  | { kind: 'budget'; income?: Num; lines?: { id?: string; name: string; amount: number }[] }
  | ({ kind: 'pension' } & Partial<Pension>)
  | ({ kind: 'payslip'; month: string; remove?: boolean } & Partial<
      Pick<Payslip, 'payDate' | 'gross' | 'tax' | 'net' | 'base' | 'extras'>
    >);

export type ChangeResult = { data: PersonalData } | { error: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const badNumber = (obj: Record<string, unknown>, keys: string[], nullable: boolean): string | null => {
  for (const k of keys) {
    if (!(k in obj) || obj[k] === undefined) continue;
    if (obj[k] === null ? !nullable : !isNum(obj[k])) return `${k} must be a number`;
  }
  return null;
};
const badDay = (obj: Record<string, unknown>, keys: string[]): string | null => {
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && !(typeof v === 'string' && DAY.test(v)))
      return `${k} must be a date (YYYY-MM-DD)`;
  }
  return null;
};
const pick = <T extends object>(change: object, keys: (keyof T)[]): Partial<T> =>
  Object.fromEntries(
    keys
      .filter((k) => (change as Record<string, unknown>)[k as string] !== undefined)
      .map((k) => [k, (change as Record<string, unknown>)[k as string]]),
  ) as Partial<T>;
const nextId = (prefix: string, ids: string[]) =>
  `${prefix}${Math.max(0, ...ids.map((id) => Number(id.slice(prefix.length))).filter(Number.isInteger)) + 1}`;

const changeCash = (data: PersonalData, c: Extract<PersonalChange, { kind: 'cash' }>, today: string): ChangeResult => {
  const bad = badNumber(c, ['balance', 'add'], false) ?? badDay(c, ['asOf']);
  if (bad) return { error: bad };
  const name = c.name?.trim();
  const at = data.cash.findIndex((a) => (c.id ? a.id === c.id : !!name && a.name.toLowerCase() === name.toLowerCase()));
  if (at < 0 && (c.id || c.remove || c.add !== undefined || c.balance === undefined || !name)) {
    if (!c.id && !name) return { error: 'Cash account needs a name' };
    const list = data.cash.map((a) => a.name).join(', ') || 'none';
    return { error: `No cash account ${c.id ? `with id ${c.id}` : `named ${name}`}. Accounts: ${list}` };
  }
  if (c.remove) return { data: { ...data, cash: data.cash.filter((_, i) => i !== at) } };
  const old =
    at < 0
      ? {
          id: nextId(
            'c',
            data.cash.map((a) => a.id),
          ),
          name: name ?? '',
          bank: '',
          balance: 0,
          asOf: today,
        }
      : data.cash[at];
  const balance = c.add !== undefined ? old.balance + c.add : (c.balance ?? old.balance);
  const moved = balance !== old.balance || at < 0;
  const account: CashAccount = {
    ...old,
    name: c.id && name ? name : old.name,
    bank: c.bank?.trim() ?? old.bank,
    balance,
    asOf: c.asOf ?? (moved ? today : old.asOf),
  };
  return {
    data: { ...data, cash: at < 0 ? [...data.cash, account] : data.cash.map((a, i) => (i === at ? account : a)) },
  };
};

const changeBudget = (data: PersonalData, c: Extract<PersonalChange, { kind: 'budget' }>): ChangeResult => {
  const bad = badNumber(c, ['income'], true);
  if (bad) return { error: bad };
  let lines = data.budget.lines;
  if (c.lines !== undefined) {
    if (!Array.isArray(c.lines)) return { error: 'lines must be a list' };
    const ids: string[] = [];
    lines = [];
    for (const l of c.lines) {
      if (!l || typeof l.name !== 'string' || !l.name.trim()) return { error: 'Each budget line needs a name' };
      if (!isNum(l.amount)) return { error: `amount of ${l.name} must be a number` };
      if (l.id === MORTGAGE_LINE_ID) continue;
      const id = l.id && !ids.includes(l.id) ? l.id : nextId('b', [...data.budget.lines.map((x) => x.id), ...ids]);
      ids.push(id);
      lines.push({ id, name: l.name.trim(), amount: l.amount });
    }
  }
  return { data: { ...data, budget: { income: c.income !== undefined ? c.income : data.budget.income, lines } } };
};

const changePayslip = (data: PersonalData, c: Extract<PersonalChange, { kind: 'payslip' }>): ChangeResult => {
  if (typeof c.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(c.month))
    return { error: 'month must be YYYY-MM' };
  const bad = badNumber(c, ['gross', 'tax', 'net', 'base'], true) ?? badDay(c, ['payDate']);
  if (bad) return { error: bad };
  if (
    c.extras !== undefined &&
    (!Array.isArray(c.extras) ||
      c.extras.some(
        (e) => !e || typeof e.label !== 'string' || !e.label.trim() || !(e.amount === null || isNum(e.amount)),
      ))
  )
    return { error: 'Each extra needs a label and a number or null' };
  const old = data.payslips.find((p) => p.month === c.month);
  if (c.remove)
    return old
      ? { data: { ...data, payslips: data.payslips.filter((p) => p !== old) } }
      : { error: `No payslip for ${c.month}` };
  const slip: Payslip = {
    ...(old ?? {
      month: c.month,
      payDate: null,
      gross: null,
      tax: null,
      net: null,
      base: null,
      extras: [],
      source: 'manual',
      edited: true,
    }),
    ...pick<Payslip>(c, ['payDate', 'gross', 'tax', 'net', 'base', 'extras']),
    edited: true,
  };
  return {
    data: {
      ...data,
      payslips: mergePayslips(
        data.payslips.filter((p) => p !== old),
        [slip],
      ).payslips,
    },
  };
};

// Validates one change and returns the new data, or an error message for the user. today (YYYY-MM-DD) dates a new or
// changed cash balance when the change gives no asOf.
export const applyChange = (
  data: PersonalData,
  change: PersonalChange,
  today = new Date().toISOString().slice(0, 10),
): ChangeResult => {
  if (!change || typeof change !== 'object') return { error: 'Change must be an object' };
  switch (change.kind) {
    case 'cash':
      return changeCash(data, change, today);
    case 'budget':
      return changeBudget(data, change);
    case 'payslip':
      return changePayslip(data, change);
    case 'mortgage': {
      const bad =
        badNumber(change, ['propertyValue', 'balance', 'ratePct', 'termYears'], true) ??
        badDay(change, ['valueAsOf', 'asOf']);
      if (bad) return { error: bad };
      if (isNum(change.ratePct) && (change.ratePct < 0 || change.ratePct > 100))
        return { error: 'ratePct must be between 0 and 100' };
      if (isNum(change.termYears) && change.termYears < 0) return { error: 'termYears must not be negative' };
      return {
        data: {
          ...data,
          mortgage: {
            ...data.mortgage,
            ...pick<Mortgage>(change, ['propertyValue', 'valueAsOf', 'balance', 'ratePct', 'termYears', 'asOf']),
          },
        },
      };
    }
    case 'pension': {
      const bad = badNumber(change, ['ratePct', 'balance'], true) ?? badDay(change, ['asOf']);
      if (bad) return { error: bad };
      if (isNum(change.ratePct) && (change.ratePct < 0 || change.ratePct > 100))
        return { error: 'ratePct must be between 0 and 100' };
      return {
        data: { ...data, pension: { ...data.pension, ...pick<Pension>(change, ['ratePct', 'balance', 'asOf']) } },
      };
    }
    default:
      return { error: `Unknown change kind: ${String((change as { kind?: unknown }).kind)}` };
  }
};

const kr = (n: number | null) => (n === null ? '-' : `${Math.round(n)} NOK`);
const totalLine = (t: IncomeTotal) => `gross ${kr(t.gross)}, tax ${kr(t.tax)}, net ${kr(t.net)}`;

export const PERSONAL_SECTIONS = ['income', 'cash', 'mortgage', 'budget', 'pension', 'worth', 'snapshots'] as const;
export type PersonalSection = (typeof PERSONAL_SECTIONS)[number];

// The snapshot as text for the finance tool, every section unless only names some. investments is the portfolio
// total in NOK; year picks year to date.
export const personalText = (
  data: PersonalData,
  investments: number | null,
  year: number,
  only: readonly PersonalSection[] = PERSONAL_SECTIONS,
): string => {
  const lines: string[] = [];
  if (only.includes('income')) {
    const income = incomeTotals(data, year);
    lines.push(`Income ${year} to date (${income.ytd.months} payslips): ${totalLine(income.ytd)}`);
    if (income.years.length) {
      lines.push('Income per year:');
      for (const y of income.years)
        lines.push(
          `- ${y.year}: ${totalLine(y)}${y.fromPayslips ? ` (from ${y.months} payslips)` : ' (annual statement)'}`,
        );
    }
  }
  if (only.includes('cash')) {
    const cash = cashSummary(data);
    lines.push(
      `Cash: ${kr(cash.total)}, covers ${cash.monthsCovered === null ? '-' : cash.monthsCovered} months of outgoings`,
    );
    for (const a of data.cash)
      lines.push(`- ${a.name}${a.bank ? ` (${a.bank})` : ''}: ${kr(a.balance)} as of ${a.asOf}`);
  }
  if (only.includes('mortgage')) {
    const m = data.mortgage,
      split = mortgageSplit(m);
    lines.push(
      `Mortgage: property ${kr(m.propertyValue)}${m.valueAsOf ? ` as of ${m.valueAsOf}` : ''}, balance ${kr(m.balance)}${m.asOf ? ` as of ${m.asOf}` : ''}, rate ${m.ratePct ?? '-'}%, ${m.termYears ?? '-'} years left`,
    );
    lines.push(
      `- Monthly payment ${kr(split.payment)}: interest ${kr(split.interest)}, principal ${kr(split.principal)}; LTV ${split.ltvPct ?? '-'}%, equity ${kr(split.equity)}`,
    );
  }
  if (only.includes('budget')) {
    const budget = budgetSummary(data);
    lines.push(
      `Budget: income ${kr(budget.income)}${data.budget.income === null ? ' (average of recent payslips)' : ''}, outgoings ${kr(budget.outgoings)}, surplus ${kr(budget.surplus)}, savings rate ${budget.savingsRatePct ?? '-'}%`,
    );
    for (const l of budget.lines) lines.push(`- ${l.name}: ${kr(l.amount)}`);
  }
  if (only.includes('pension')) {
    const p = data.pension;
    lines.push(`Pension: ${kr(p.balance)}${p.asOf ? ` as of ${p.asOf}` : ''}, employer rate ${p.ratePct ?? '-'}%`);
  }
  if (only.includes('worth')) {
    const worth = netWorth(data, investments);
    lines.push(
      `Net worth: ${kr(worth.total)} (cash ${kr(worth.cash)}, investments ${kr(worth.investments)}, home equity ${kr(worth.equity)}, pension ${kr(worth.pension)})`,
    );
  }
  const recent = only.includes('snapshots') ? data.snapshots.slice(-5).reverse() : [];
  if (recent.length) {
    lines.push('Recent snapshots:');
    for (const s of recent) lines.push(`- ${s.day}: ${kr(s.total)}`);
  }
  return lines.join('\n');
};
