import type { CashAccount, Mortgage, Payslip, PersonalChange, PersonalData } from '../../../shared/finance/personal';

export type FieldKind = 'text' | 'number' | 'day' | 'month';
export type Field = { key: string; label: string; kind: FieldKind; required?: boolean };
export type Line = { id?: string; name: string; amount: string };
export type Form = { values: Record<string, string>; lines: Line[] };

// What a sheet edits: one section, or one cash account or payslip month (no id or month: a new one).
export type PersonalEdit =
  | { kind: 'cash'; account?: CashAccount }
  | { kind: 'payslip'; payslip?: Payslip }
  | { kind: 'mortgage' }
  | { kind: 'budget' }
  | { kind: 'pension' };

const CASH: Field[] = [
  { key: 'name', label: 'Name', kind: 'text', required: true },
  { key: 'bank', label: 'Bank', kind: 'text' },
  { key: 'balance', label: 'Balance (NOK)', kind: 'number', required: true },
  { key: 'asOf', label: 'As of', kind: 'day' },
];
const PAYSLIP: Field[] = [
  { key: 'month', label: 'Month', kind: 'month', required: true },
  { key: 'payDate', label: 'Pay date', kind: 'day' },
  { key: 'gross', label: 'Gross (NOK)', kind: 'number' },
  { key: 'tax', label: 'Tax withheld (NOK)', kind: 'number' },
  { key: 'net', label: 'Net (NOK)', kind: 'number' },
  { key: 'base', label: 'Base salary (NOK)', kind: 'number' },
];
const MORTGAGE: Field[] = [
  { key: 'propertyValue', label: 'Property value (NOK)', kind: 'number' },
  { key: 'valueAsOf', label: 'Value as of', kind: 'day' },
  { key: 'balance', label: 'Balance (NOK)', kind: 'number' },
  { key: 'asOf', label: 'Balance as of', kind: 'day' },
  { key: 'ratePct', label: 'Yearly rate (%)', kind: 'number' },
  { key: 'termYears', label: 'Years left', kind: 'number' },
];
const BUDGET: Field[] = [
  { key: 'income', label: 'Monthly income (NOK), empty for the payslip average', kind: 'number' },
];
const PENSION: Field[] = [
  { key: 'ratePct', label: 'Employer rate (%)', kind: 'number' },
  { key: 'balance', label: 'Balance (NOK)', kind: 'number' },
  { key: 'asOf', label: 'As of', kind: 'day' },
];

export const editFields = (edit: PersonalEdit): Field[] =>
  edit.kind === 'cash'
    ? CASH
    : edit.kind === 'payslip'
      ? edit.payslip
        ? PAYSLIP.filter((f) => f.key !== 'month')
        : PAYSLIP
      : edit.kind === 'mortgage'
        ? MORTGAGE
        : edit.kind === 'budget'
          ? BUDGET
          : PENSION;

export const editTitle = (edit: PersonalEdit): string =>
  edit.kind === 'cash'
    ? edit.account
      ? `Edit ${edit.account.name}`
      : 'Add cash account'
    : edit.kind === 'payslip'
      ? edit.payslip
        ? `Edit payslip ${edit.payslip.month}`
        : 'Add payslip month'
      : edit.kind === 'mortgage'
        ? 'Edit mortgage'
        : edit.kind === 'budget'
          ? 'Edit budget'
          : 'Edit pension';

// Lines the sheet lists under the fields: budget outgoings or payslip extras.
export const linesLabel = (edit: PersonalEdit): string | null =>
  edit.kind === 'budget' ? 'Outgoings per month' : edit.kind === 'payslip' ? 'Extras' : null;

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));

export function initialForm(edit: PersonalEdit, data: PersonalData): Form {
  const src: Record<string, unknown> =
    edit.kind === 'cash'
      ? (edit.account ?? {})
      : edit.kind === 'payslip'
        ? (edit.payslip ?? {})
        : edit.kind === 'mortgage'
          ? data.mortgage
          : edit.kind === 'budget'
            ? data.budget
            : data.pension;
  const values = Object.fromEntries(editFields(edit).map((f) => [f.key, text(src[f.key])]));
  const lines =
    edit.kind === 'budget'
      ? data.budget.lines.map((l) => ({ id: l.id, name: l.name, amount: text(l.amount) }))
      : edit.kind === 'payslip'
        ? (edit.payslip?.extras ?? []).map((e) => ({ name: e.label, amount: text(e.amount) }))
        : [];
  return { values, lines };
}

// A number as typed: spaces and nbsp ignored, comma or dot decimals. Empty is null.
export const readNumber = (s: string): number | null | undefined => {
  const t = s
    .replace(/[\s  ]/g, '')
    .replace(',', '.')
    .replace(/^[−–]/, '-');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
};

function readField(f: Field, raw: string): { value: string | number | null } | { error: string } {
  const s = raw.trim();
  if (!s) return f.required ? { error: `${f.label} is needed` } : { value: null };
  if (f.kind === 'number') {
    const n = readNumber(s);
    return n === undefined ? { error: `${f.label} must be a number` } : { value: n };
  }
  if (f.kind === 'day' && !/^\d{4}-\d{2}-\d{2}$/.test(s)) return { error: `${f.label} must be a date (YYYY-MM-DD)` };
  if (f.kind === 'month' && !/^\d{4}-\d{2}$/.test(s)) return { error: `${f.label} must be a month (YYYY-MM)` };
  return { value: s };
}

function readLines(lines: Line[]): { lines: { id?: string; name: string; amount: number }[] } | { error: string } {
  const out: { id?: string; name: string; amount: number }[] = [];
  for (const l of lines) {
    const name = l.name.trim();
    if (!name && !l.amount.trim()) continue;
    const amount = readNumber(l.amount);
    if (!name) return { error: 'Every line needs a name' };
    if (amount === null || amount === undefined) return { error: `${name} needs an amount` };
    out.push({ ...(l.id ? { id: l.id } : {}), name, amount });
  }
  return { lines: out };
}

// The one change a sheet posts, or the first field it cannot read.
export function formChange(edit: PersonalEdit, form: Form): { change: PersonalChange } | { error: string } {
  const v: Record<string, string | number | null> = {};
  for (const f of editFields(edit)) {
    const r = readField(f, form.values[f.key] ?? '');
    if ('error' in r) return r;
    v[f.key] = r.value;
  }
  if (edit.kind === 'cash') {
    const c = {
      kind: 'cash' as const,
      ...(edit.account ? { id: edit.account.id } : {}),
      name: v.name as string,
      bank: (v.bank as string | null) ?? '',
      balance: v.balance as number,
    };
    return { change: v.asOf ? { ...c, asOf: v.asOf as string } : c };
  }
  if (edit.kind === 'payslip') {
    const r = readLines(form.lines);
    if ('error' in r) return r;
    const month = edit.payslip?.month ?? (v.month as string);
    const { month: _, ...fields } = v;
    return {
      change: {
        kind: 'payslip',
        month,
        ...fields,
        extras: r.lines.map((l) => ({ label: l.name, amount: l.amount })),
      } as PersonalChange,
    };
  }
  if (edit.kind === 'budget') {
    const r = readLines(form.lines);
    if ('error' in r) return r;
    return { change: { kind: 'budget', income: v.income as number | null, lines: r.lines } };
  }
  return {
    change: { kind: edit.kind, ...v } as Extract<PersonalChange, { kind: 'mortgage' | 'pension' }> & Partial<Mortgage>,
  };
}

export const removeChange = (edit: PersonalEdit): PersonalChange | null =>
  edit.kind === 'cash' && edit.account
    ? { kind: 'cash', id: edit.account.id, remove: true }
    : edit.kind === 'payslip' && edit.payslip
      ? { kind: 'payslip', month: edit.payslip.month, remove: true }
      : null;
