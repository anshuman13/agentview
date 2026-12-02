import { incomeTotals, recentPayslips, type Payslip, type PersonalData } from '../../../shared/personal';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/Panel';
import { Section } from '../ui/Section';
import { Skeleton } from '../ui/Skeleton';
import { PairBars, chartColor } from './charts';
import { Stat } from './Portfolio';
import type { PersonalPage } from './personalApi';

const nok = (n: number | null) => (n === null ? '-' : `${Math.round(n).toLocaleString('nb-NO')} NOK`);
const amount = (n: number | null) => (n === null ? '-' : Math.round(n).toLocaleString('nb-NO'));
const monthLabel = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString([], { month: 'short', year: 'numeric' });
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

export function Personal({ page, error, reload, now }: { page: PersonalPage | null; error: string | null; reload: () => void; now: number }) {
  if (error) return <EmptyState size="sm" icon="graph-line" title="Could not load My finances" hint={error} action={<Button size="sm" onClick={reload}>Retry</Button>} />;
  if (!page) return <Skeleton />;
  return (
    <div className="fn-personal">
      <Income data={page.data} year={new Date(now).getFullYear()} />
    </div>
  );
}
