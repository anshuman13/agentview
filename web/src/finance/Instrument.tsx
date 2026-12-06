import type { FinanceData } from '../../../shared/finance/finance';
import { priceSeries } from '../../../shared/finance/market';
import { detailPage, instrumentNumbers, noDataText } from '../../../shared/finance/world';
import { EmptyState, Button, IconButton, KeyValueList, Loading, SectionHeader } from '../ui';
import { cx } from '../ui/util';
import { LineChart, chartColor } from '../ui';
import { pct, toneOf } from './financeLogic';
import { VixTerm } from './Market';
import type { MarketPage } from './marketApi';
import { ymd } from '../../../shared/util';
import { StockScreen, usePriceScale } from './Stock';
import { useInstrument } from './useWorld';
import type { InstrumentPage } from './worldApi';

const digits = (n: number) => (Math.abs(n) < 10 ? 4 : 2);
const num = (n: number) =>
  n.toLocaleString('nb-NO', { minimumFractionDigits: digits(n), maximumFractionDigits: digits(n) });
const sign = (n: number) => `${n > 0 ? '+' : ''}${num(n)}`;
const tone = (n: number | null) => cx(n !== null && n > 0 && 'fn-up', n !== null && n < 0 && 'fn-down');
const time = (t: number) =>
  new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const longDay = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

const VIX_KEY = 'VIX.CBOE';
const CHANGES = [
  ['1M', 'm1'],
  ['YTD', 'ytd'],
  ['1Y', 'y1'],
  ['5Y', 'y5'],
  ['10Y', 'y10'],
] as const;

export function Top({ title, name, onBack }: { title: string; name?: string; onBack: () => void }) {
  return (
    <span className="fn-head-top fn-watch-top">
      <IconButton icon="arrow-left" label="Back" onClick={onBack} />
      <span className="fn-head-label">{title}</span>
      {name && name !== title && <span className="fn-note">{name}</span>}
    </span>
  );
}

// An index, FX pair, rate, commodity, future or crypto: price chart over up to 10 years and key numbers, no earnings or options.
function InstrumentScreen({
  page,
  market,
  onBack,
}: {
  page: InstrumentPage;
  market: MarketPage | null;
  onBack: () => void;
}) {
  const { range, log, controls, points } = usePriceScale();
  const r = page.row;
  const title = r?.symbol ?? page.key;
  const top = <Top title={title} name={r?.name ?? page.opened?.name} onBack={onBack} />;
  const tags = [r?.via, r?.label].filter(Boolean).join(' · ');
  if (page.status !== 'ok')
    return (
      <div className="fn-stock">
        {top}
        <EmptyState
          look="line"
          title={
            page.status === 'unavailable'
              ? noDataText(page.status, page.reason)
              : page.loading
                ? 'Loading history'
                : 'Not synced yet'
          }
        />
      </div>
    );
  const n = instrumentNumbers(page, Date.now());
  const rate = r?.kind === 'rate';
  const value = (v: number) =>
    rate ? `${v.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%` : num(v);
  const series = priceSeries(n.bars, range, ymd(Date.now()));
  const range52 = n.high52 !== null && n.low52 !== null ? `${value(n.low52)} - ${value(n.high52)}` : '-';
  return (
    <div className="fn-stock">
      {top}
      {tags && <div className="fn-note">{tags}</div>}
      {page.key === VIX_KEY && market && <VixTerm market={market} />}
      <div>
        <SectionHeader label="Price" meta={controls} />
        <figure className="fn-chart">
          {series.changeAbs !== null && (
            <figcaption>
              <span className={cx('fn-num', tone(series.changeAbs))}>
                {sign(series.changeAbs)}
                {series.changePct !== null && <span className="fn-gain-pct"> {pct(series.changePct)}</span>}
              </span>
            </figcaption>
          )}
          {series.points.length ? (
            <LineChart
              series={[
                {
                  key: page.key,
                  color: chartColor(0),
                  points: points(series.points).map((p) => ({ day: p.day, value: p.close })),
                },
              ]}
              log={log}
              format={value}
              label={`${title} closes, ${range}${log ? ', log scale' : ''}`}
            />
          ) : (
            <EmptyState
              look="line"
              title={page.loading ? <Loading text="Loading history" /> : 'No closes stored yet'}
            />
          )}
          {n.historyFrom && <span className="fn-note">History from {longDay(n.historyFrom)}</span>}
        </figure>
      </div>
      <div>
        <SectionHeader label="Key numbers" />
        <KeyValueList
          label="Key numbers"
          items={[
            {
              label: 'Last',
              value: (
                <>
                  {n.last === null ? '-' : value(n.last)}
                  {n.at && (
                    <span className="fn-note"> {time(n.at) + (r?.stale && r.day ? `, quote from ${r.day}` : '')}</span>
                  )}
                </>
              ),
            },
            {
              label: 'Day',
              value: `${pct(n.changes.day)}${n.dayAbs === null ? '' : ` (${sign(n.dayAbs)})`}`,
              tone: toneOf(n.changes.day),
            },
            ...CHANGES.map(([label, k]) => ({ label, value: pct(n.changes[k]), tone: toneOf(n.changes[k]) })),
            {
              label: '52-week range',
              value: (
                <>
                  {range52}
                  {n.fromHighPct !== null && (
                    <span className="fn-note">
                      {' '}
                      {pct(n.fromHighPct)} from high, {pct(n.fromLowPct)} from low
                    </span>
                  )}
                </>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}

// The detail page for a Finance key: tracked and opened stocks and ETFs and watchlist symbols get the stock page, the rest the instrument page.
export function DetailScreen({
  symbol,
  data,
  mine,
  market,
  onBack,
  onUpload,
  onWatched,
}: {
  symbol: string;
  data: FinanceData;
  mine: boolean;
  market: MarketPage | null;
  onBack: () => void;
  onUpload: () => void;
  onWatched: () => void;
}) {
  const kind = detailPage(symbol, market?.watchlist.map((w) => w.symbol) ?? []);
  const inst = useInstrument(kind === 'stock' ? null : symbol);
  const stock = kind === 'stock' || (kind === null && !!inst.error) || !!inst.data?.stock;
  if (stock)
    return (
      <StockScreen symbol={symbol} data={data} mine={mine} onBack={onBack} onUpload={onUpload} onWatched={onWatched} />
    );
  if (inst.error)
    return (
      <div className="fn-stock">
        <Top title={symbol} onBack={onBack} />
        <div className="fn-note fn-bad" role="alert">
          {inst.error}
        </div>
        <span>
          <Button small onClick={() => void inst.reload()}>
            Retry
          </Button>
        </span>
      </div>
    );
  if (!inst.data)
    return (
      <div className="fn-stock">
        <Top title={symbol} onBack={onBack} />
        <EmptyState look="line" title={`Loading ${symbol}`} />
      </div>
    );
  return <InstrumentScreen page={inst.data} market={market} onBack={onBack} />;
}
