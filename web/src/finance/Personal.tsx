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
import { Button, IconButton, EmptyState, Pressable, SectionHeader, Skeleton, SegmentedControl } from '../ui';
import { LineChart, PairBars, StatTile, chartColor } from '../ui';
import { ymd } from '../../../shared/util';
import { PersonalSheet } from './FinanceSheets';
import type { PersonalPage } from './personalApi';
import type { PersonalEdit } from './personalForm';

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
      <div className="fn-table-wrap">
        <table className="fn-table">
          <thead>
            <tr>
              <th>Year</th>
              <th className="num">Gross</th>
              <th className="num">Tax</th>
              <th className="num">Net</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {years.map((y) => (
              <tr key={y.year}>
                <td className="fn-num">{y.year}</td>
                <td className="num fn-num">{amount(y.gross)}</td>
                <td className="num fn-num">{amount(y.tax)}</td>
                <td className="num fn-num">{amount(y.net)}</td>
                <td className="fn-note">
                  {y.fromPayslips
                    ? `from payslips, ${y.months} ${y.months === 1 ? 'month' : 'months'}`
                    : 'annual statement'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SectionHeader label="Months" />
      <div className="fn-table-wrap">
        <table className="fn-table">
          <thead>
            <tr>
              <th>Month</th>
              <th>Paid</th>
              <th className="num">Gross</th>
              <th className="num">Tax</th>
              <th className="num">Net</th>
              <th className="num">Base</th>
              <th>Extras</th>
            </tr>
          </thead>
          <tbody>
            {months.map((p) => (
              <tr key={p.month}>
                <td>
                  <Pressable
                    type="button"
                    className="fn-link"
                    aria-label={`Edit payslip ${p.month}`}
                    onClick={() => onEdit({ kind: 'payslip', payslip: p })}
                  >
                    {monthLabel(p.month)}
                  </Pressable>
                  {p.edited && <span className="fn-note"> · edited</span>}
                </td>
                <td className="fn-num">{p.payDate ?? '-'}</td>
                <td className="num fn-num">{amount(p.gross)}</td>
                <td className="num fn-num">{amount(p.tax)}</td>
                <td className="num fn-num">{amount(p.net)}</td>
                <td className="num fn-num">{amount(p.base)}</td>
                <td className="fn-note">{extrasText(p)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
        <div className="fn-table-wrap">
          <table className="fn-table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Bank</th>
                <th className="num">Balance</th>
                <th>As of</th>
              </tr>
            </thead>
            <tbody>
              {data.cash.map((a) => (
                <tr key={a.id}>
                  <td>
                    <Pressable
                      type="button"
                      className="fn-link"
                      aria-label={`Edit ${a.name}`}
                      onClick={() => onEdit({ kind: 'cash', account: a })}
                    >
                      {a.name}
                    </Pressable>
                  </td>
                  <td className="fn-note">{a.bank || '-'}</td>
                  <td className="num fn-num">{amount(a.balance)}</td>
                  <td className="fn-num">{a.asOf || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
        <div className="fn-table-wrap">
          <table className="fn-table">
            <thead>
              <tr>
                <th>Outgoing</th>
                <th className="num">Per month</th>
              </tr>
            </thead>
            <tbody>
              {b.lines.map((l) => (
                <tr key={l.id}>
                  <td>
                    {l.name}
                    {l.id === MORTGAGE_LINE_ID && <span className="fn-note"> · from the mortgage</span>}
                  </td>
                  <td className="num fn-num">{amount(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
