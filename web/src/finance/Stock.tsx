import { useState } from 'react';
import { holdingRows, tradeGap, type FinanceData } from '../../../shared/finance/finance';
import {
  STOCK_RANGES,
  chartCloses,
  type Bar,
  ivNote,
  keyNumbers,
  optionMarket,
  priceSeries,
  quoteSession,
  stockAsk,
  tradeMarkers,
  type Earnings,
  type OptionSide,
  type OptionMarket,
  type OptionSnap,
  type StockRange,
} from '../../../shared/finance/market';
import { ask } from '../codex/data/ask/ask';
import { Button, IconButton, Loading, Pressable, SectionHeader, toast, SegmentedControl } from '../ui';
import { cx } from '../ui/util';
import { LineChart, chartColor } from './charts';
import { addWatch, refreshOptions } from './marketApi';

import { loadErrorText } from '../../../shared/chat/loadError';
import { weeklyPoints } from '../../../shared/finance/world';
import { Stat, TradeGapNote } from './Portfolio';
import { useStock } from './useMarket';
import { errText, ymd } from '../../../shared/util';

const num = (n: number) => n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sign = (n: number) => `${n > 0 ? '+' : ''}${num(n)}`;
const pct = (n: number | null) => (n === null ? '-' : `${sign(n)}%`);
const plainPct = (n: number | null) => (n === null ? '-' : `${num(n)}%`);
const nok = (n: number) => `${Math.round(n).toLocaleString('nb-NO')} NOK`;
const qty = (n: number) => n.toLocaleString('nb-NO', { maximumFractionDigits: 4 });
const tone = (n: number | null) => cx(n !== null && n > 0 && 'fn-up', n !== null && n < 0 && 'fn-down');
const longDay = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const asOf = (t: number) => {
  const d = new Date(t);
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};
const time = (t: number) =>
  new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const SCALE_PREF = 'av.finance.scale';
const readLog = () => {
  try {
    return localStorage.getItem(SCALE_PREF) === 'log';
  } catch {
    return false;
  }
};
const WEEKLY_RANGES: StockRange[] = ['5Y', '10Y'];

// Price range chips and the Linear / Log toggle (remembered per device); ranges over 2Y draw weekly points.
export function usePriceScale() {
  const [range, setRange] = useState<StockRange>('1Y');
  const [log, setLogState] = useState(readLog);
  const setLog = (v: boolean) => {
    setLogState(v);
    try {
      localStorage.setItem(SCALE_PREF, v ? 'log' : 'linear');
    } catch {}
  };
  const controls = (
    <span className="fn-ranges">
      <SegmentedControl
        label="Range"
        options={STOCK_RANGES.map((v) => ({ value: v, label: v }))}
        value={range}
        onChange={setRange}
      />
      <span className="view-seg fn-scale" role="radiogroup" aria-label="Price scale">
        {([false, true] as const).map((v) => (
          <Pressable
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={log === v}
            className={log === v ? 'on' : ''}
            onClick={() => setLog(v)}
          >
            {v ? 'Log' : 'Linear'}
          </Pressable>
        ))}
      </span>
    </span>
  );
  const points = (pts: Bar[]) => (WEEKLY_RANGES.includes(range) ? weeklyPoints(pts) : pts);
  return { range, log, controls, points };
}

function EarningsBlock({ earnings }: { earnings: Earnings | null }) {
  return (
    <div className="fn-earnings">
      <SectionHeader label="Earnings" />
      {earnings?.nextDate && (
        <div className="fn-stats">
          <Stat label="Next date" value={longDay(earnings.nextDate)} />
        </div>
      )}
      {earnings?.summary ? (
        <div className="fn-insight">
          <span className="fn-note">
            {[
              earnings.kind === 'recap' ? 'Recap' : earnings.kind === 'preview' ? 'Preview' : 'Insight',
              earnings.at && longDay(earnings.at),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <p>{earnings.summary}</p>
        </div>
      ) : (
        <div className="fn-note">
          {earnings ? 'IB has no earnings insights for this company' : 'No earnings insight'}
        </div>
      )}
    </div>
  );
}

const OPTION_ROWS: [string, (s: OptionSide) => string][] = [
  ['Bid', (s) => (s.bid === null ? '-' : num(s.bid))],
  ['Ask', (s) => (s.ask === null ? '-' : num(s.ask))],
  ['Implied volatility', (s) => plainPct(s.iv)],
  ['Delta', (s) => (s.delta === null ? '-' : num(s.delta))],
  ['Theta', (s) => (s.theta === null ? '-' : num(s.theta))],
  ['Break-even', (s) => (s.breakEven === null ? '-' : num(s.breakEven))],
];

// The ATM call and put near 91 days out, loaded on demand: each refresh is an IB query of up to 2 minutes.
function OptionsBlock({ symbol, cached, market }: { symbol: string; cached: OptionSnap | null; market: OptionMarket }) {
  const [snap, setSnap] = useState(cached);
  const [state, setState] = useState<{ busy: boolean; done: boolean; error: string | null }>({
    busy: false,
    done: false,
    error: null,
  });
  const refresh = async () => {
    setState({ busy: true, done: false, error: null });
    try {
      const { options } = await refreshOptions(symbol);
      setSnap(options ?? null);
      setState({ busy: false, done: true, error: null });
    } catch (e) {
      setState({ busy: false, done: false, error: errText(e) });
    }
  };
  const action = (
    <Button small variant="ghost" icon="refresh" disabled={state.busy} onClick={() => void refresh()}>
      Refresh
    </Button>
  );
  return (
    <div className="fn-options">
      <SectionHeader label="Options" meta={action} />
      {state.error && (
        <div className="fn-note fn-bad" role="alert">
          {state.error}
        </div>
      )}
      {snap ? (
        <>
          <div className="fn-note">
            Expiry {longDay(snap.expiry)} · strike {num(snap.strike)} · as of {asOf(snap.at)}
          </div>
          {ivNote(snap, market) && <div className="fn-note">{ivNote(snap, market)}</div>}
          <div className="fn-table-wrap">
            <table className="fn-table">
              <thead>
                <tr>
                  <th />
                  <th className="num">Call</th>
                  <th className="num">Put</th>
                </tr>
              </thead>
              <tbody>
                {OPTION_ROWS.map(([label, f]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    <td className="num fn-num">{f(snap.call)}</td>
                    <td className="num fn-num">{f(snap.put)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : state.busy ? (
        <Loading text="Loading options from IB" />
      ) : (
        <div className="fn-note">
          {state.done ? 'No options' : 'Refresh loads the ATM call and put about 3 months out'}
        </div>
      )}
    </div>
  );
}

// One symbol's page: price chart with my trades, key numbers, earnings, options and Ask Claude.
export function StockScreen({
  symbol,
  data,
  mine,
  onBack,
  onUpload,
  onWatched,
}: {
  symbol: string;
  data: FinanceData;
  mine: boolean;
  onBack: () => void;
  onUpload: () => void;
  onWatched?: () => void;
}) {
  const { range, log, controls, points } = usePriceScale();
  const stock = useStock(symbol);
  const [watching, setWatching] = useState(false);
  // A tracked or opened stock keeps its stored closes when it goes on the watchlist.
  const watch = () => {
    const e = stock.data?.entry;
    if (!e?.conid || watching) return;
    setWatching(true);
    addWatch({
      symbol: e.symbol,
      conid: e.conid,
      exchange: e.exchange,
      secType: e.secType,
      name: e.name,
      currency: e.currency || undefined,
    })
      .then(
        () => {
          toast(`Added ${e.symbol} to the watchlist`);
          void stock.reload();
          onWatched?.();
        },
        (err) => toast(`Could not add ${e.symbol}: ${loadErrorText(err instanceof Error ? err.message : String(err))}`),
      )
      .finally(() => setWatching(false));
  };
  const today = ymd(Date.now());
  const held = mine ? holdingRows(data) : [];
  const top = (
    <span className="fn-head-top fn-watch-top">
      <IconButton icon="arrow-left" label="Back" onClick={onBack} />
      <span className="fn-head-label">{symbol}</span>
      {stock.data?.entry.name && stock.data.entry.name !== symbol && (
        <span className="fn-note">{stock.data.entry.name}</span>
      )}
      {stock.data && (
        <Button
          small
          variant="ghost"
          icon="sparkle"
          className="fn-stock-ask"
          onClick={() => {
            const d = stock.data!;
            ask(
              stockAsk(
                d.entry,
                keyNumbers(symbol, d.quote, held, d.options),
                mine ? data.txns : [],
                d.earnings,
                d.options,
                !mine,
              ),
              'personal',
            );
          }}
        >
          Ask Claude
        </Button>
      )}
      {stock.data?.watched === false && (
        <Button small icon="add" disabled={!stock.data.entry.conid || watching} onClick={watch}>
          {watching ? 'Adding…' : 'Add to watchlist'}
        </Button>
      )}
    </span>
  );
  if (stock.error)
    return (
      <div className="fn-stock">
        {top}
        <div className="fn-note fn-bad" role="alert">
          {stock.error}
        </div>
        <span>
          <Button small onClick={() => void stock.reload()}>
            Retry
          </Button>
        </span>
      </div>
    );
  if (!stock.data)
    return (
      <div className="fn-stock">
        {top}
        <div className="fn-note fn-empty">Loading {symbol}</div>
      </div>
    );
  const { entry, quote, bars, earnings } = stock.data;
  const cur = entry.currency ? ` ${entry.currency}` : '';
  const series = priceSeries(chartCloses(bars, quote, entry), range, today);
  const markers = !mine
    ? []
    : tradeMarkers(data.txns, symbol, range, today).map((m) => ({
        day: m.day,
        kind: m.kind,
        label: `${m.kind === 'buy' ? 'Buy' : 'Sell'} ${qty(m.quantity)} at ${num(m.price)}${cur}, ${longDay(m.day)}`,
      }));
  const k = keyNumbers(symbol, quote, held, stock.data.options);
  const gap = mine && tradeGap(data, symbol);
  const range52 = k.high52 !== null && k.low52 !== null ? `${num(k.low52)} - ${num(k.high52)}` : '-';
  return (
    <div className="fn-stock">
      {top}
      <div>
        <SectionHeader label="Price" meta={controls} />
        <figure className="fn-chart">
          {series.changeAbs !== null && (
            <figcaption>
              <span className={cx('fn-num', tone(series.changeAbs))}>
                {sign(series.changeAbs)}
                {cur}
                {series.changePct !== null && <span className="fn-gain-pct"> {pct(series.changePct)}</span>}
              </span>
              {markers.length > 0 && <span className="fn-note">▲ buy ▼ sell</span>}
            </figcaption>
          )}
          {bars.length ? (
            <LineChart
              series={[
                {
                  key: symbol,
                  color: chartColor(0),
                  points: points(series.points).map((p) => ({ day: p.day, value: p.close })),
                },
              ]}
              markers={markers}
              log={log}
              format={num}
              label={`${symbol} closes, ${range}${log ? ', log scale' : ''}`}
            />
          ) : (
            <div className="fn-note fn-empty">
              <Loading text="Loading prices" />
            </div>
          )}
          {gap && <TradeGapNote day={gap} onUpload={onUpload} />}
        </figure>
      </div>
      <div>
        <SectionHeader label="Key numbers" />
        <div className="fn-stats">
          <Stat
            label="Last"
            value={k.last === null ? '-' : `${num(k.last)}${cur}`}
            note={
              k.at
                ? time(k.at) + (quoteSession({ at: k.at }, entry) === 'after hours' ? ', after hours' : '')
                : undefined
            }
          />
          <Stat
            label="Day"
            value={k.dayAbs === null ? '-' : sign(k.dayAbs)}
            className={tone(k.dayAbs)}
            note={k.dayPct === null ? undefined : pct(k.dayPct)}
          />
          <Stat label="YTD" value={pct(k.ytdPct)} className={tone(k.ytdPct)} />
          <Stat
            label="52-week range"
            value={range52}
            note={k.fromHighPct === null ? undefined : `${pct(k.fromHighPct)} from high, ${pct(k.fromLowPct)} from low`}
          />
          <Stat label="Dividend yield" value={plainPct(k.divYield)} />
          <Stat
            label="Volatility"
            value={`${plainPct(k.hv)} / ${plainPct(k.iv)}`}
            note={k.ivFromOptions ? 'Historical 30 days / implied from options' : 'Historical 30 days / implied'}
          />
          {k.position && (
            <Stat
              label="My position"
              value={k.position.valueNok === null ? qty(k.position.quantity) : nok(k.position.valueNok)}
              note={[
                `${qty(k.position.quantity)} shares`,
                k.position.gainNok !== null &&
                  `${k.position.gainNok > 0 ? '+' : ''}${nok(k.position.gainNok)}${k.position.gainPct !== null ? ` (${pct(k.position.gainPct)})` : ''}`,
              ]
                .filter(Boolean)
                .join(', ')}
            />
          )}
        </div>
      </div>
      <EarningsBlock earnings={earnings} />
      <OptionsBlock key={symbol} symbol={symbol} cached={stock.data.options} market={optionMarket(stock.data.entry)} />
    </div>
  );
}
