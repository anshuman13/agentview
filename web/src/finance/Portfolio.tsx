import { useState, type ReactNode } from 'react';
import {
  SERIES_RANGES,
  holdingRows,
  summary,
  tradeGap,
  valueSeries,
  type FinanceData,
  type SeriesRange,
} from '../../../shared/finance/finance';
import {
  INDEX_SYMBOLS,
  drawdown,
  gainBars,
  portfolioLine,
  realisedGain,
  rebased,
  sectorShares,
  taxEstimate,
} from '../../../shared/finance/market';
import { BarChart, LineChart, Pressable, SectionHeader, SegmentedControl, ShareBar, chartColor } from '../ui';
import { slices } from './financeLogic';
import { cx } from '../ui/util';
import type { MarketPage } from './marketApi';
import { useStock } from './useMarket';
import { ymd } from '../../../shared/util';

const nok = (n: number) => `${Math.round(n).toLocaleString('nb-NO')} NOK`;
const signedNok = (n: number) => `${n > 0 ? '+' : ''}${nok(n)}`;
const tone = (n: number | null) => cx('fn-num', n !== null && n > 0 && 'fn-up', n !== null && n < 0 && 'fn-down');
const pctText = (n: number | null) =>
  n === null ? '-' : `${n.toLocaleString('nb-NO', { maximumFractionDigits: 1 })}%`;

type View = 'value' | 'vs';
const VIEW_LABEL: Record<View, string> = { value: 'Value', vs: 'vs SPY QQQ' };
const SOURCE_LABEL = { twr: 'Time-weighted return, deposits excluded', value: 'NOK value, deposits count as gains' };

function Ranges({ range, onRange }: { range: SeriesRange; onRange: (r: SeriesRange) => void }) {
  return (
    <SegmentedControl
      label="Range"
      options={SERIES_RANGES.map((v) => ({ value: v, label: v }))}
      value={range}
      onChange={onRange}
    />
  );
}

function VsIndexes({ data, range, today }: { data: FinanceData; range: SeriesRange; today: string }) {
  const spy = useStock('SPY');
  const qqq = useStock('QQQ');
  const values = valueSeries(data.snapshots, range, today);
  const line = portfolioLine(data.snapshots, values, range, today);
  const lines = rebased(
    [
      { key: 'Portfolio', points: line.points },
      { key: 'SPY', points: spy.data?.bars ?? [] },
      { key: 'QQQ', points: qqq.data?.bars ?? [] },
    ],
    range,
    today,
  );
  const missing = INDEX_SYMBOLS.filter((_, i) => !lines[i + 1].points.length);
  const last = (i: number) => lines[i].points[lines[i].points.length - 1]?.close ?? null;
  return (
    <figure className="fn-chart">
      <figcaption>
        <span className="fn-note">{SOURCE_LABEL[line.source]}</span>
        <span className="fn-vs">
          {lines.map(
            (l, i) =>
              last(i) !== null && (
                <span key={l.key} className={tone(last(i)! - 100)}>
                  {l.key} {last(i)! > 100 ? '+' : ''}
                  {pctText(last(i)! - 100)}
                </span>
              ),
          )}
        </span>
      </figcaption>
      <LineChart
        series={lines.map((l, i) => ({
          key: l.key,
          label: l.key,
          color: chartColor(i),
          points: l.points.map((p) => ({ day: p.day, value: p.close })),
        }))}
        baseline={100}
        format={(n) => n.toLocaleString('nb-NO', { maximumFractionDigits: 1 })}
        label={`Portfolio vs SPY and QQQ, rebased to 100, ${range}`}
      />
      {missing.length > 0 && <span className="fn-note">No price history for {missing.join(' and ')} yet</span>}
    </figure>
  );
}

export function ValueChart({ data, now }: { data: FinanceData; now: number }) {
  const [range, setRange] = useState<SeriesRange>('1Y');
  const [view, setView] = useState<View>('value');
  const today = ymd(now);
  const pts = valueSeries(data.snapshots, range, today);
  const change = pts.length > 1 ? pts[pts.length - 1].valueNok - pts[0].valueNok : 0;
  const chips = (
    <span className="fn-ranges">
      <SegmentedControl
        label="Chart"
        options={(['value', 'vs'] as const).map((v) => ({ value: v, label: VIEW_LABEL[v] }))}
        value={view}
        onChange={setView}
      />
      <span className="fn-chip-gap" />
      <Ranges range={range} onRange={setRange} />
    </span>
  );
  return (
    <div>
      <SectionHeader label="Value" meta={chips} />
      {view === 'vs' ? (
        <VsIndexes data={data} range={range} today={today} />
      ) : (
        <figure className="fn-chart">
          {pts.length > 0 && (
            <figcaption>
              <span className={tone(change)}>{signedNok(change)}</span>
            </figcaption>
          )}
          <LineChart
            series={[
              { key: 'value', color: chartColor(0), points: pts.map((p) => ({ day: p.day, value: p.valueNok })) },
            ]}
            format={nok}
            label={`Total value in NOK, ${range}`}
          />
        </figure>
      )}
    </div>
  );
}

// Held stocks whose buys are older than the IB sync reaches: say so and offer the statement upload.
export function TradeGapNote({ day, onUpload }: { day: string; onUpload: () => void }) {
  const date = new Date(`${day}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <span className="fn-note fn-gap">
      Trades before {date} are not in the IB sync.{' '}
      <Pressable type="button" className="fn-gap-upload" onClick={onUpload}>
        Upload an IB activity statement to add them
      </Pressable>
    </span>
  );
}

export function Stat({
  label,
  value,
  className,
  note,
}: {
  label: string;
  value: string;
  className?: string;
  note?: ReactNode;
}) {
  return (
    <span className="fn-stat">
      <span className="fn-note">{label}</span>
      <span className={cx('fn-num fn-stat-value', className)}>{value}</span>
      {note && <span className="fn-note">{note}</span>}
    </span>
  );
}

export function Portfolio({
  data,
  market,
  now,
  onUpload,
}: {
  data: FinanceData;
  market: MarketPage | null;
  now: number;
  onUpload: () => void;
}) {
  const [range, setRange] = useState<SeriesRange>('1Y');
  const rows = holdingRows(data);
  const gains = gainBars(data);
  const dd = drawdown(valueSeries(data.snapshots, range, ymd(now)));
  const realised = realisedGain(data.txns);
  const gap = rows.map((r) => tradeGap(data, r.symbol)).find((d) => d !== null);
  const tax = taxEstimate(rows);
  const unrealised = tax.gainsNok + tax.lossesNok;
  const ddDays = dd.peakDay && dd.troughDay ? `${dd.peakDay} to ${dd.troughDay}` : undefined;
  return (
    <div className="fn-portfolio">
      <SectionHeader label="Portfolio" />
      <div className="fn-sub-head">
        <span className="fn-split-label">Gain per holding</span>
      </div>
      <BarChart
        rows={gains.map((g) => ({ key: g.symbol, label: g.symbol || g.name, value: g.gainNok }))}
        format={nok}
        label="Gain per holding in NOK"
      />
      <div className="fn-allocation">
        <ShareBar label="Currencies" rows={slices(summary(data).byCurrency)} format={nok} min={1} />
        <ShareBar label="Sectors" rows={slices(sectorShares(data, market ?? {}))} format={nok} min={1} />
      </div>
      <div className="fn-sub-head">
        <span className="fn-split-label">Drawdown</span>
        <span className="fn-ranges">
          <Ranges range={range} onRange={setRange} />
        </span>
      </div>
      <div className="fn-stats">
        <Stat label="From peak" value={pctText(dd.currentPct)} className={tone(dd.currentPct)} />
        <Stat label={`Largest, ${range}`} value={pctText(dd.maxPct)} className={tone(dd.maxPct)} note={ddDays} />
      </div>
      <div className="fn-sub-head">
        <span className="fn-split-label">Gains</span>
      </div>
      <div className="fn-stats">
        <Stat
          label="Realised"
          value={signedNok(realised.totalNok)}
          className={tone(realised.totalNok)}
          note={
            gap ? (
              <TradeGapNote day={gap} onUpload={onUpload} />
            ) : realised.skipped ? (
              `${realised.skipped} sells without cost skipped`
            ) : (
              'Sells against average cost'
            )
          }
        />
        <Stat label="Unrealised" value={signedNok(unrealised)} className={tone(unrealised)} note="Current holdings" />
        <Stat label="Tax estimate" value={nok(tax.taxNok)} note={tax.note} />
      </div>
    </div>
  );
}
