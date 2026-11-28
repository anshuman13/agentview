import { syncErrorHint } from '../../../shared/finance';
import { INDEX_SYMBOLS, STRESS_NOTE, vixTerm, type Quote } from '../../../shared/market';
import { Icon } from '../ui/Icon';
import { Section } from '../ui/Section';
import { cx } from '../ui/util';
import { CurveChart, chartColor } from './charts';
import type { MarketPage } from './marketApi';

const num = (n: number) => n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sign = (n: number) => `${n > 0 ? '+' : ''}${num(n)}`;
const tone = (n: number | null) => cx('fn-num', n !== null && n > 0 && 'fn-up', n !== null && n < 0 && 'fn-down');
const when = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function IndexRow({ symbol, quote: q }: { symbol: string; quote?: Quote }) {
  return (
    <tr>
      <td className="fn-inst"><span className="fn-inst-name">{symbol}</span></td>
      <td className="num fn-num">{q?.last != null ? num(q.last) : '-'}</td>
      <td className={cx('num', tone(q?.dayAbs ?? null))}>
        {q?.dayAbs != null ? sign(q.dayAbs) : '-'}
        {q?.dayPct != null && <span className="fn-gain-pct"> {sign(q.dayPct)}%</span>}
      </td>
      <td className={cx('num', tone(q?.ytdPct ?? null))}>{q?.ytdPct != null ? `${sign(q.ytdPct)}%` : '-'}</td>
    </tr>
  );
}

export function Market({ market, error }: { market: MarketPage | null; error: string | null }) {
  if (!market) return error ? <div><Section label="Market" /><div className="fn-error" role="alert"><Icon name="error" /><span>Could not load market data: {error}</span></div></div> : null;
  const term = vixTerm(market.gauges, market.closes);
  const times = [term.at, ...INDEX_SYMBOLS.map((s) => market.quotes[s]?.at ?? null)].filter((t): t is number => !!t);
  const asOf = times.length ? Math.max(...times) : null;
  const err = market.sync.lastError;
  const hint = err && syncErrorHint(err.message);
  return (
    <div>
      <Section label="Market" action={asOf ? <span className="fn-note">as of {when(asOf)}</span> : undefined} />
      {err && (
        <div className="fn-error" role="alert">
          <Icon name="error" />
          <span>Market sync failed {when(err.at)}: {err.message}{hint && <>. {hint}</>}</span>
        </div>
      )}
      <div className="fn-market">
        <figure className="fn-chart">
          <figcaption>
            <span className="fn-split-label">VIX term structure</span>
            {term.stress && <span className="fn-stress">{STRESS_NOTE}</span>}
          </figcaption>
          <CurveChart
            points={term.points.map((p) => ({ label: p.label, values: [p.last, p.prev] }))}
            lines={[{ label: 'Today', color: chartColor(0) }, { label: 'Prev close', color: 'var(--fg-muted)' }]}
            format={num}
            label="VIX term structure, today and previous close"
          />
          <span className="fn-tenors">
            {term.points.map((p) => (
              <span key={p.symbol} className="fn-tenor" title={p.symbol}>
                <span className="fn-note">{p.label}</span>
                <span className="fn-num">{p.last !== null ? num(p.last) : '-'}</span>
                <span className={tone(p.dayAbs)}>{p.dayAbs !== null ? sign(p.dayAbs) : ''}</span>
              </span>
            ))}
          </span>
        </figure>
        <div className="fn-table-wrap">
          <table className="fn-table">
            <thead>
              <tr>
                <th>Index</th>
                <th className="num">Last</th>
                <th className="num">Day</th>
                <th className="num">YTD</th>
              </tr>
            </thead>
            <tbody>
              {INDEX_SYMBOLS.map((s) => <IndexRow key={s} symbol={s} quote={market.quotes[s]} />)}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
