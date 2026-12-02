import { useState } from 'react';
import { budgetSummary, cashSummary, incomeTotals, MORTGAGE_LINE_ID, mortgageSplit, netWorth, recentPayslips, WORTH_RANGES, worthSeries, type Payslip, type PersonalData, type WorthRange } from '../../../shared/personal';
import { Button, Chip } from '../ui/Button';
import { EmptyState } from '../ui/Panel';
import { Section } from '../ui/Section';
import { Skeleton } from '../ui/Skeleton';
import { LineChart, PairBars, chartColor } from './charts';
import { localDay, Stat } from './Portfolio';
import type { PersonalPage } from './personalApi';

const nok = (n: number | null) => (n === null ? '-' : `${Math.round(n).toLocaleString('nb-NO')} NOK`);
const amount = (n: number | null) => (n === null ? '-' : Math.round(n).toLocaleString('nb-NO'));
const monthLabel = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString([], { month: 'short', year: 'numeric' });
const pct = (n: number | null) => (n === null ? '-' : `${n.toLocaleString('nb-NO')} %`);
const asOf = (day: string | null) => (day ? `as of ${day}` : undefined);
const extrasText = (p: Payslip) => p.extras.map((e) => `${e.label} ${amount(e.amount)}`).join(', ') || '-';

function Income({ data, year }: { data: PersonalData; year: number }) {
  const { ytd, years } = incomeTotals(data, year);
  const months = [...data.payslips].sort((a, b) => b.month.localeCompare(a.month));
  if (!months.length && !years.length) return (
    <div>
      <Section label="Income" />
      <span className="fn-note">No payslips yet. Import them with the finance tool's import_payslips.</span>
    </div>
  );
  return (
    <div>
      <Section label="Income" />
      <div className="fn-stats">
        <Stat label={`Gross ${year}`} value={nok(ytd.gross)} note={`${ytd.months} ${ytd.months === 1 ? 'month' : 'months'}`} />
        <Stat label={`Tax ${year}`} value={nok(ytd.tax)} />
        <Stat label={`Net ${year}`} value={nok(ytd.net)} />
      </div>
      <div className="fn-sub-head"><span className="fn-split-label">Last 12 months</span></div>
      <PairBars
        rows={recentPayslips(data.payslips).map((p) => ({ key: p.month, label: monthLabel(p.month), values: [p.gross, p.net] }))}
        series={[{ label: 'Gross', color: chartColor(0) }, { label: 'Net', color: chartColor(1) }]}
        format={nok}
        label="Gross and net pay per month, last 12 months"
      />
      <div className="fn-sub-head"><span className="fn-split-label">Per year</span></div>
      <div className="fn-table-wrap">
        <table className="fn-table">
          <thead><tr><th>Year</th><th className="num">Gross</th><th className="num">Tax</th><th className="num">Net</th><th>Source</th></tr></thead>
          <tbody>
            {years.map((y) => (
              <tr key={y.year}>
                <td className="fn-num">{y.year}</td>
                <td className="num fn-num">{amount(y.gross)}</td>
                <td className="num fn-num">{amount(y.tax)}</td>
                <td className="num fn-num">{amount(y.net)}</td>
                <td className="fn-note">{y.fromPayslips ? `from payslips, ${y.months} ${y.months === 1 ? 'month' : 'months'}` : 'annual statement'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="fn-sub-head"><span className="fn-split-label">Months</span></div>
      <div className="fn-table-wrap">
        <table className="fn-table">
          <thead><tr><th>Month</th><th>Paid</th><th className="num">Gross</th><th className="num">Tax</th><th className="num">Net</th><th className="num">Base</th><th>Extras</th></tr></thead>
          <tbody>
            {months.map((p) => (
              <tr key={p.month}>
                <td>{monthLabel(p.month)}{p.edited && <span className="fn-note"> · edited</span>}</td>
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

function Cash({ data }: { data: PersonalData }) {
  const { total, monthsCovered } = cashSummary(data);
  return (
    <div>
      <Section label="Cash" />
      <div className="fn-stats">
        <Stat label="Total cash" value={nok(total)} note={monthsCovered === null ? 'covers - months of outgoings' : `covers ${monthsCovered.toLocaleString('nb-NO')} months of outgoings`} />
      </div>
      {data.cash.length ? (
        <div className="fn-table-wrap">
          <table className="fn-table">
            <thead><tr><th>Account</th><th>Bank</th><th className="num">Balance</th><th>As of</th></tr></thead>
            <tbody>
              {data.cash.map((a) => (
                <tr key={a.id}>
                  <td>{a.name}</td>
                  <td className="fn-note">{a.bank || '-'}</td>
                  <td className="num fn-num">{amount(a.balance)}</td>
                  <td className="fn-num">{a.asOf || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <span className="fn-note">No cash accounts yet.</span>}
    </div>
  );
}

function Mortgage({ data }: { data: PersonalData }) {
  const m = data.mortgage;
  const split = mortgageSplit(m);
  return (
    <div>
      <Section label="Mortgage" />
      <div className="fn-stats">
        <Stat label="Property value" value={nok(m.propertyValue)} note={asOf(m.valueAsOf)} />
        <Stat label="Balance" value={nok(m.balance)} note={asOf(m.asOf)} />
        <Stat label="Equity" value={nok(split.equity)} note={`loan to value ${pct(split.ltvPct)}`} />
      </div>
      <div className="fn-stats">
        <Stat label="Monthly payment" value={nok(split.payment)} note={`${pct(m.ratePct)} rate, ${m.termYears ?? '-'} years left`} />
        <Stat label="Interest this month" value={nok(split.interest)} />
        <Stat label="Principal this month" value={nok(split.principal)} />
      </div>
    </div>
  );
}

function Budget({ data }: { data: PersonalData }) {
  const b = budgetSummary(data);
  return (
    <div>
      <Section label="Budget" />
      <div className="fn-stats">
        <Stat label="Monthly income" value={nok(b.income)} note={data.budget.income === null ? 'average net of the last 3 payslips' : undefined} />
        <Stat label="Outgoings" value={nok(b.outgoings)} />
        <Stat label="Surplus" value={nok(b.surplus)} className={b.surplus !== null && b.surplus < 0 ? 'fn-down' : undefined} note={`savings rate ${pct(b.savingsRatePct)}`} />
      </div>
      {b.lines.length ? (
        <div className="fn-table-wrap">
          <table className="fn-table">
            <thead><tr><th>Outgoing</th><th className="num">Per month</th></tr></thead>
            <tbody>
              {b.lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.name}{l.id === MORTGAGE_LINE_ID && <span className="fn-note"> · from the mortgage</span>}</td>
                  <td className="num fn-num">{amount(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <span className="fn-note">No budget lines yet.</span>}
    </div>
  );
}

function Pension({ data }: { data: PersonalData }) {
  const p = data.pension;
  return (
    <div>
      <Section label="Pension" />
      <div className="fn-stats">
        <Stat label="Balance" value={nok(p.balance)} note={asOf(p.asOf)} />
        <Stat label="Employer rate" value={pct(p.ratePct)} />
      </div>
    </div>
  );
}

function NetWorth({ data, investments, now }: { data: PersonalData; investments: number | null; now: number }) {
  const [range, setRange] = useState<WorthRange>('1Y');
  const w = netWorth(data, investments);
  const pts = worthSeries(data.snapshots, range, localDay(now));
  const ranges = <span className="fn-ranges">{WORTH_RANGES.map((r) => <Chip key={r} size="sm" on={r === range} aria-pressed={r === range} onClick={() => setRange(r)}>{r}</Chip>)}</span>;
  return (
    <div>
      <Section label="Net worth" action={ranges} />
      <div className="fn-stats">
        <Stat label="Total" value={nok(w.total)} />
        <Stat label="Cash" value={nok(w.cash)} />
        <Stat label="Investments" value={nok(investments === null ? null : w.investments)} />
        <Stat label="Home equity" value={nok(w.equity)} />
        <Stat label="Pension" value={nok(w.pension)} />
      </div>
      <figure className="fn-chart">
        <LineChart series={[{ key: 'total', color: chartColor(0), points: pts.map((s) => ({ day: s.day, value: s.total })) }]} format={nok} label={`Net worth in NOK, ${range}`} />
      </figure>
    </div>
  );
}

export function Personal({ page, error, reload, now }: { page: PersonalPage | null; error: string | null; reload: () => void; now: number }) {
  if (error) return <EmptyState size="sm" icon="graph-line" title="Could not load My finances" hint={error} action={<Button size="sm" onClick={reload}>Retry</Button>} />;
  if (!page) return <Skeleton />;
  return (
    <div className="fn-personal">
      <Income data={page.data} year={new Date(now).getFullYear()} />
      <Cash data={page.data} />
      <Mortgage data={page.data} />
      <Budget data={page.data} />
      <Pension data={page.data} />
      <NetWorth data={page.data} investments={page.investments} now={now} />
    </div>
  );
}
