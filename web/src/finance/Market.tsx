import { STRESS_NOTE, vixTerm } from '../../../shared/finance/market';
import { SectionHeader, Tooltip } from '../ui';
import { cx } from '../ui/util';
import { CurveChart, chartColor } from './charts';
import type { MarketPage } from './marketApi';

const num = (n: number) => n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sign = (n: number) => `${n > 0 ? '+' : ''}${num(n)}`;
const tone = (n: number | null) => cx('fn-num', n !== null && n > 0 && 'fn-up', n !== null && n < 0 && 'fn-down');
const when = (t: number) =>
  new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// The VIX page's term structure (9 days to 6 months, today and previous close) with the stress note.
export function VixTerm({ market }: { market: MarketPage }) {
  const term = vixTerm(market.gauges, market.closes);
  return (
    <div>
      <SectionHeader
        label="Term structure"
        meta={term.at ? <span className="fn-note">as of {when(term.at)}</span> : undefined}
      />
      <figure className="fn-chart">
        {term.stress && (
          <figcaption>
            <span className="fn-stress">{STRESS_NOTE}</span>
          </figcaption>
        )}
        <CurveChart
          points={term.points.map((p) => ({ label: p.label, values: [p.last, p.prev] }))}
          lines={[
            { label: 'Today', color: chartColor(0) },
            { label: 'Prev close', color: 'var(--fg-muted)' },
          ]}
          format={num}
          label="VIX term structure, today and previous close"
        />
        <span className="fn-tenors">
          {term.points.map((p) => (
            <Tooltip key={p.symbol} text={p.symbol}>
              <span className="fn-tenor">
                <span className="fn-note">{p.label}</span>
                <span className="fn-num">{p.last !== null ? num(p.last) : '-'}</span>
                <span className={tone(p.dayAbs)}>{p.dayAbs !== null ? sign(p.dayAbs) : ''}</span>
              </span>
            </Tooltip>
          ))}
        </span>
      </figure>
    </div>
  );
}
