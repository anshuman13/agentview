import { useState } from 'react';
import { Button, Chip } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { EmptyState } from '../ui/Panel';
import { Row } from '../ui/Row';
import { Section } from '../ui/Section';
import { Skeleton } from '../ui/Skeleton';
import { cx } from '../ui/util';
import { HOLDING_SORTS, SERIES_RANGES, holdingRows, staleness, summary, syncErrorHint, valueSeries, type Account, type FinanceData, type HoldingSort, type SeriesRange, type Share } from '../../../shared/finance';
import { useFinance } from './useFinance';
import '../styles/features/finance.css';

const nok = (n: number) => `${Math.round(n).toLocaleString('nb-NO')} NOK`;
const pct = (share: number) => `${Math.round(share * 100)}%`;

function Shares({ label, rows }: { label: string; rows: Share[] }) {
  if (rows.length < 2) return null;
  return (
    <div className="fn-split">
      <span className="fn-split-label">{label}</span>
      {rows.map((r) => (
        <span key={r.key} className="fn-share">
          <span className="fn-share-name">{r.label}</span>
          <span className="fn-num">{nok(r.valueNok)}</span>
          <span className="fn-num fn-pct">{pct(r.share)}</span>
        </span>
      ))}
    </div>
  );
}

function Header({ data }: { data: FinanceData }) {
  const s = summary(data);
  return (
    <div className="fn-head">
      <span className="fn-head-label">Total</span>
      <span className="fn-total fn-num">{nok(s.totalNok)}</span>
      {s.note && <span className="fn-note">{s.note}</span>}
      <Shares label="Accounts" rows={s.byAccount} />
      <Shares label="Currencies" rows={s.byCurrency} />
    </div>
  );
}

function AccountRow({ account: a, share, now }: { account: Account; share?: Share; now: number }) {
  const st = staleness(a, now);
  const hint = a.lastError && syncErrorHint(a.lastError.message);
  return (
    <div className="fn-account">
      <Row
        plain
        leading={<Icon name="graph-line" />}
        title={a.name === a.id ? a.id : `${a.name} · ${a.id}`}
        meta={<><span className={cx(st.stale && 'fn-stale')} title={a.updatedAt ? new Date(a.updatedAt).toLocaleString() : undefined}>{st.text}</span> · {a.source}</>}
        state={<span className="fn-num">{share ? nok(share.valueNok) : 'No holdings'}</span>}
      />
      {a.lastError && (
        <div className="fn-error" role="alert">
          <Icon name="error" />
          <span>Sync failed {new Date(a.lastError.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}: {a.lastError.message}{hint && <>. {hint}</>}</span>
        </div>
      )}
    </div>
  );
}

const localDay = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const shortDay = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

function ValueChart({ data, now }: { data: FinanceData; now: number }) {
  const [range, setRange] = useState<SeriesRange>('1Y');
  const pts = valueSeries(data.snapshots, range, localDay(now));
  const values = pts.map((p) => p.valueNok);
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${(pts.length > 1 ? (i / (pts.length - 1)) * 100 : 50).toFixed(2)},${(95 - ((p.valueNok - lo) / span) * 90).toFixed(2)}`).join('');
  const change = pts.length > 1 ? values[values.length - 1] - values[0] : 0;
  return (
    <div>
      <Section label="Value" action={<span className="fn-ranges">{SERIES_RANGES.map((r) => <Chip key={r} size="sm" on={r === range} aria-pressed={r === range} onClick={() => setRange(r)}>{r}</Chip>)}</span>} />
      {pts.length ? (
        <figure className="fn-chart">
          <figcaption>
            <span className={cx('fn-num', change > 0 && 'fn-up', change < 0 && 'fn-down')}>{change > 0 ? '+' : ''}{nok(change)}</span>
            <span className="fn-note">{shortDay(pts[0].day)} - {shortDay(pts[pts.length - 1].day)}</span>
          </figcaption>
          <div className="fn-plot">
            <svg className="fn-line" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`Total value in NOK, ${range}`}>
              {[5, 50, 95].map((y) => <line key={y} className="grid" x1="0" x2="100" y1={y} y2={y} />)}
              <path d={pts.length > 1 ? d : `${d}l0.01,0`} />
            </svg>
            <span className="fn-axis fn-num"><span>{nok(hi)}</span><span>{nok(lo)}</span></span>
          </div>
        </figure>
      ) : <div className="fn-note fn-empty">No values in this range</div>}
    </div>
  );
}

const qty = (n: number) => n.toLocaleString('nb-NO', { maximumFractionDigits: 4 });
const SORT_LABEL: Record<HoldingSort, string> = { value: 'Value', gain: 'Gain', weight: 'Weight' };

function Holdings({ data }: { data: FinanceData }) {
  const [sort, setSort] = useState<HoldingSort>('value');
  const rows = holdingRows(data, sort);
  const many = data.accounts.length > 1;
  return (
    <div>
      <Section label="Holdings" count={rows.length} action={<span className="fn-ranges">{HOLDING_SORTS.map((s) => <Chip key={s} size="sm" on={s === sort} aria-pressed={s === sort} onClick={() => setSort(s)}>{SORT_LABEL[s]}</Chip>)}</span>} />
      {rows.length ? (
        <div className="fn-table-wrap">
          <table className="fn-table">
            <thead>
              <tr>
                <th>Instrument</th>
                <th className="num">Quantity</th>
                <th className="num">Cost</th>
                <th className="num" aria-sort={sort === 'value' ? 'descending' : undefined}>Value</th>
                <th className="num" aria-sort={sort === 'gain' ? 'descending' : undefined}>Gain</th>
                <th className="num" aria-sort={sort === 'weight' ? 'descending' : undefined}>Weight</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.accountId}:${r.symbol || r.name}`}>
                  <td className="fn-inst">
                    <span className="fn-inst-name">{r.name || r.symbol}</span>
                    <span className="fn-note">{[r.name && r.symbol, many && r.accountId].filter(Boolean).join(' · ')}</span>
                  </td>
                  <td className="num fn-num">{qty(r.quantity)}</td>
                  <td className="num fn-num">{r.costNok === null ? '-' : nok(r.costNok)}</td>
                  <td className="num fn-num">{r.valueNok === null ? `${qty(r.valueLocal)} ${r.currency}` : nok(r.valueNok)}</td>
                  <td className={cx('num fn-num', r.gainNok !== null && r.gainNok > 0 && 'fn-up', r.gainNok !== null && r.gainNok < 0 && 'fn-down')}>
                    {r.gainNok === null ? '-' : <>{r.gainNok > 0 ? '+' : ''}{nok(r.gainNok)}{r.gainPct !== null && <span className="fn-gain-pct"> {r.gainPct > 0 ? '+' : ''}{Math.round(r.gainPct)}%</span>}</>}
                  </td>
                  <td className="num fn-num">{r.weight === null ? '-' : pct(r.weight)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <div className="fn-note fn-empty">No holdings</div>}
    </div>
  );
}

export function Finance({ shown }: { shown: boolean }) {
  const { data, error, reload } = useFinance(shown);
  if (error) return <EmptyState size="sm" icon="graph-line" title="Could not load finance" hint={error} action={<Button size="sm" onClick={() => void reload()}>Retry</Button>} />;
  if (!data) return <Skeleton />;
  if (!data.accounts.length) return <EmptyState icon="graph-line" title="No finance data yet" />;
  const shares = new Map(summary(data).byAccount.map((s) => [s.key, s]));
  const now = Date.now();
  return (
    <div className="wk"><div className="wk-scroll"><div className="mt-page fn-page">
      <Header data={data} />
      <ValueChart data={data} now={now} />
      <Holdings data={data} />
      <div>
        <Section label="Accounts" count={data.accounts.length} />
        <div className="ui-group">
          {data.accounts.map((a) => <AccountRow key={a.id} account={a} share={shares.get(a.id)} now={now} />)}
        </div>
      </div>
    </div></div></div>
  );
}
