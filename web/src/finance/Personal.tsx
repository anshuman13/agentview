import { useState } from 'react';
import {
  budgetSummary,
  cashSummary,
  incomeTotals,
  MORTGAGE_LINE_ID,
  mortgageSplit,
  netWorth,
  recentPayslips,
  WORTH_RANGES,
  worthSeries,
  type Payslip,
  type PersonalData,
  type WorthRange,
} from '../../../shared/finance/personal';
import { Button, IconButton, EmptyState, SectionHeader, Skeleton, SegmentedControl } from '../ui';
import { LineChart, PairBars, StatTile, chartColor } from '../ui';
import { ymd } from '../../../shared/util';
import { PersonalSheet } from './FinanceSheets';
import type { PersonalPage } from './personalApi';
import type { PersonalEdit } from './personalForm';
import { Rows, ValueRow } from './Rows';

const nok = (n: number | null) => (n === null ? '-' : `${Math.round(n).toLocaleString('nb-NO')} NOK`);
const amount = (n: number | null) => (n === null ? '-' : Math.round(n).toLocaleString('nb-NO'));
const monthLabel = (month: string) =>
  new Date(`${month}-01T00:00:00`).toLocaleDateString([], { month: 'short', year: 'numeric' });
const pct = (n: number | null) => (n === null ? '-' : `${n.toLocaleString('nb-NO')} %`);
const asOf = (day: string | null) => (day ? `as of ${day}` : undefined);
type OnEdit = (edit: PersonalEdit) => void;
const editButton = (label: string, onClick: () => void, icon = 'edit') => (
  <IconButton icon={icon} label={label} onClick={onClick} />
);

const extrasText = (p: Payslip) => p.extras.map((e) => `${e.label} ${amount(e.amount)}`).join(', ') || '-';

function Income({ data, year, onEdit }: { data: PersonalData; year: number; onEdit: OnEdit }) {
  const add = editButton('Add payslip month', () => onEdit({ kind: 'payslip' }), 'add');
  const { ytd, years } = incomeTotals(data, year);
  const months = [...data.payslips].sort((a, b) => b.month.localeCompare(a.month));
  if (!months.length && !years.length)
    return (
      <div>
        <SectionHeader label="Income" meta={add} />
        <span className="fn-note">No payslips yet. Import them with the finance tool's import_payslips.</span>
      </div>
    );
  return (
    <div>
      <SectionHeader label="Income" meta={add} />
      <div className="fn-stats">
        <StatTile
          label={`Gross ${year}`}
          value={nok(ytd.gross)}
          note={`${ytd.months} ${ytd.months === 1 ? 'month' : 'months'}`}
        />
        <StatTile label={`Tax ${year}`} value={nok(ytd.tax)} />
        <StatTile label={`Net ${year}`} value={nok(ytd.net)} />
      </div>
      <SectionHeader label="Last 12 months" />
      <PairBars
        rows={recentPayslips(data.payslips).map((p) => ({
          key: p.month,
          label: monthLabel(p.month),
          values: [p.gross, p.net],
        }))}
        series={[
          { label: 'Gross', color: chartColor(0) },
          { label: 'Net', color: chartColor(1) },
        ]}
        format={nok}
        label="Gross and net pay per month, last 12 months"
      />
      <SectionHeader label="Per year" />
      <Rows label="Income per year">
        {years.map((y) => (
          <ValueRow
            key={y.year}
            label={String(y.year)}
            meta={`Net ${amount(y.net)} · ${
              y.fromPayslips ? `from payslips, ${y.months} ${y.months === 1 ? 'month' : 'months'}` : 'annual statement'
            }`}
            tip={`Gross ${amount(y.gross)} · Tax ${amount(y.tax)} · Net ${amount(y.net)}`}
            value={amount(y.gross)}
          />
        ))}
      </Rows>
      <SectionHeader label="Months" />
      <Rows label="Payslip months">
        {months.map((p) => (
          <ValueRow
            key={p.month}
            label={p.edited ? `${monthLabel(p.month)} · edited` : monthLabel(p.month)}
            meta={[p.payDate && `paid ${p.payDate}`, `net ${amount(p.net)}`].filter(Boolean).join(' · ')}
            tip={`Gross ${amount(p.gross)} · Tax ${amount(p.tax)} · Net ${amount(p.net)} · Base ${amount(p.base)} · Extras ${extrasText(p)}`}
            value={amount(p.gross)}
            onClick={() => onEdit({ kind: 'payslip', payslip: p })}
          />
        ))}
      </Rows>
    </div>
  );
}

function Cash({ data, onEdit }: { data: PersonalData; onEdit: OnEdit }) {
  const { total, monthsCovered } = cashSummary(data);
  return (
    <div>
      <SectionHeader label="Cash" meta={editButton('Add cash account', () => onEdit({ kind: 'cash' }), 'add')} />
      <div className="fn-stats">
        <StatTile
          label="Total cash"
          value={nok(total)}
          note={
            monthsCovered === null
              ? 'covers - months of outgoings'
              : `covers ${monthsCovered.toLocaleString('nb-NO')} months of outgoings`
          }
        />
      </div>
      {data.cash.length ? (
        <Rows label="Cash accounts">
          {data.cash.map((a) => (
            <ValueRow
              key={a.id}
              label={a.name}
              meta={[a.bank, a.asOf && `as of ${a.asOf}`].filter(Boolean).join(' · ')}
              value={amount(a.balance)}
              onClick={() => onEdit({ kind: 'cash', account: a })}
            />
          ))}
        </Rows>
      ) : (
        <span className="fn-note">No cash accounts yet.</span>
      )}
    </div>
  );
}

function Mortgage({ data, onEdit }: { data: PersonalData; onEdit: OnEdit }) {
  const m = data.mortgage;
  const split = mortgageSplit(m);
  return (
    <div>
      <SectionHeader label="Mortgage" meta={editButton('Edit mortgage', () => onEdit({ kind: 'mortgage' }))} />
      <div className="fn-stats">
        <StatTile label="Property value" value={nok(m.propertyValue)} note={asOf(m.valueAsOf)} />
        <StatTile label="Balance" value={nok(m.balance)} note={asOf(m.asOf)} />
        <StatTile label="Equity" value={nok(split.equity)} note={`loan to value ${pct(split.ltvPct)}`} />
      </div>
      <div className="fn-stats">
        <StatTile
          label="Monthly payment"
          value={nok(split.payment)}
          note={`${pct(m.ratePct)} rate, ${m.termYears ?? '-'} years left`}
        />
        <StatTile label="Interest this month" value={nok(split.interest)} />
        <StatTile label="Principal this month" value={nok(split.principal)} />
      </div>
    </div>
  );
}

function Budget({ data, onEdit }: { data: PersonalData; onEdit: OnEdit }) {
  const b = budgetSummary(data);
  return (
    <div>
      <SectionHeader label="Budget" meta={editButton('Edit budget', () => onEdit({ kind: 'budget' }))} />
      <div className="fn-stats">
        <StatTile
          label="Monthly income"
          value={nok(b.income)}
          note={data.budget.income === null ? 'average net of the last 3 payslips' : undefined}
        />
        <StatTile label="Outgoings" value={nok(b.outgoings)} />
        <StatTile
          label="Surplus"
          value={nok(b.surplus)}
          className={b.surplus !== null && b.surplus < 0 ? 'fn-down' : undefined}
          note={`savings rate ${pct(b.savingsRatePct)}`}
        />
      </div>
      {b.lines.length ? (
        <Rows label="Outgoings">
          {b.lines.map((l) => (
            <ValueRow
              key={l.id}
              label={l.name}
              meta={l.id === MORTGAGE_LINE_ID ? 'from the mortgage' : undefined}
              value={amount(l.amount)}
            />
          ))}
        </Rows>
      ) : (
        <span className="fn-note">No budget lines yet.</span>
      )}
    </div>
  );
}

function Pension({ data, onEdit }: { data: PersonalData; onEdit: OnEdit }) {
  const p = data.pension;
  return (
    <div>
      <SectionHeader label="Pension" meta={editButton('Edit pension', () => onEdit({ kind: 'pension' }))} />
      <div className="fn-stats">
        <StatTile label="Balance" value={nok(p.balance)} note={asOf(p.asOf)} />
        <StatTile label="Employer rate" value={pct(p.ratePct)} />
      </div>
    </div>
  );
}

function NetWorth({ data, investments, now }: { data: PersonalData; investments: number | null; now: number }) {
  const [range, setRange] = useState<WorthRange>('1Y');
  const w = netWorth(data, investments);
  const pts = worthSeries(data.snapshots, range, ymd(now));
  const ranges = (
    <span className="fn-ranges">
      <SegmentedControl
        label="Range"
        options={WORTH_RANGES.map((v) => ({ value: v, label: v }))}
        value={range}
        onChange={setRange}
      />
    </span>
  );
  return (
    <div>
      <SectionHeader label="Net worth" meta={ranges} />
      <div className="fn-stats">
        <StatTile label="Total" value={nok(w.total)} />
        <StatTile label="Cash" value={nok(w.cash)} />
        <StatTile label="Investments" value={nok(investments === null ? null : w.investments)} />
        <StatTile label="Home equity" value={nok(w.equity)} />
        <StatTile label="Pension" value={nok(w.pension)} />
      </div>
      <figure className="fn-chart">
        <LineChart
          series={[{ key: 'total', color: chartColor(0), points: pts.map((s) => ({ day: s.day, value: s.total })) }]}
          format={nok}
          label={`Net worth in NOK, ${range}`}
        />
      </figure>
    </div>
  );
}

export function Personal({
  page,
  error,
  reload,
  now,
}: {
  page: PersonalPage | null;
  error: string | null;
  reload: () => void;
  now: number;
}) {
  const [edit, setEdit] = useState<PersonalEdit | null>(null);
  if (error)
    return (
      <EmptyState
        look="line"
        size="sm"
        icon="graph-line"
        title="Could not load My finances"
        hint={error}
        action={
          <Button small onClick={reload}>
            Retry
          </Button>
        }
      />
    );
  if (!page) return <Skeleton />;
  return (
    <div className="fn-personal">
      <Income data={page.data} year={new Date(now).getFullYear()} onEdit={setEdit} />
      <Cash data={page.data} onEdit={setEdit} />
      <Mortgage data={page.data} onEdit={setEdit} />
      <Budget data={page.data} onEdit={setEdit} />
      <Pension data={page.data} onEdit={setEdit} />
      <NetWorth data={page.data} investments={page.investments} now={now} />
      {edit && <PersonalSheet edit={edit} data={page.data} onClose={() => setEdit(null)} onSaved={reload} />}
    </div>
  );
}
