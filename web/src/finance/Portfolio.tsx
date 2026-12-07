import { useState } from 'react';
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
import {
  BarChart,
  LineChart,
  Pressable,
  SectionHeader,
  SegmentedControl,
  SettingsRow,
  ShareBar,
  StatTile,
  chartColor,
  statChange,
} from '../ui';
import { slices, toneOf } from './financeLogic';
import { cx } from '../ui/util';
import type { MarketPage } from './marketApi';
import { useStock } from './useMarket';
import { ymd } from '../../../shared/util';

const nok = (n: number) => `${Math.round(n).toLocaleString('nb-NO')} NOK`;
const signedNok = (n: number) => `${n > 0 ? '+' : ''}${nok(n)}`;
const tone = (n: number | null) => cx('fn-num', n !== null && n > 0 && 'fn-up', n !== null && n < 0 && 'fn-down');
const pctText = (n: number | null) =>
  n === null ? '-' : `${n.toLocaleString('nb-NO', { maximumFractionDigits: 1 })}%`;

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

// The first screen: the total with its change over the range, and the one value line it explains.
export function Overview({ data, now }: { data: FinanceData; now: number }) {
  const [range, setRange] = useState<SeriesRange>('1Y');
  const s = summary(data);
  const pts = valueSeries(data.snapshots, range, ymd(now));
  const first = pts[0]?.valueNok;
  const last = pts[pts.length - 1]?.valueNok;
  const change = pts.length > 1 ? last - first : null;
  return (
    <div className="fn-overview">
      <div className="fn-overview-bar">
        <StatTile
          label="Total"
          value={nok(s.totalNok)}
          change={pts.length > 1 ? statChange(last, first) : null}
          note={
            [change !== null && `${signedNok(change)} in ${range}`, s.note].filter(Boolean).join(' · ') || undefined
          }
        />
        <Ranges range={range} onRange={setRange} />
      </div>
      <LineChart
        series={[{ key: 'value', color: chartColor(0), points: pts.map((p) => ({ day: p.day, value: p.valueNok })) }]}
        format={nok}
        label={`Total value in NOK, ${range}`}
      />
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

// The top of the Holdings page: one share bar (accounts when two or more, else currencies), the others behind a row.
export function Allocation({ data, market }: { data: FinanceData; market: MarketPage | null }) {
  const [open, setOpen] = useState<string | null>(null);
  const s = summary(data);
  const splits = [
    { label: 'Accounts', noun: 'accounts', rows: s.byAccount.length > 1 ? slices(s.byAccount) : [] },
    { label: 'Currencies', noun: 'currencies', rows: slices(s.byCurrency) },
    { label: 'Sectors', noun: 'sectors', rows: slices(sectorShares(data, market ?? {})) },
  ].filter((sp) => sp.rows.length);
  const [first, ...rest] = splits;
  if (!first) return null;
  return (
    <div className="fn-allocation">
      <ShareBar label={first.label} rows={first.rows} format={nok} min={1} />
      {rest.length > 0 && (
        <div className="ui-group">
          {rest.map((sp) => (
            <div key={sp.label}>
              <SettingsRow
                label={sp.label}
                hint={`${sp.rows.length} ${sp.noun}`}
                onClick={() => setOpen(open === sp.label ? null : sp.label)}
              />
              {open === sp.label && <ShareBar label={sp.label} rows={sp.rows} format={nok} min={1} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Below the holdings: the portfolio against SPY and QQQ, gain per holding, drawdown and gains.
export function Returns({ data, now, onUpload }: { data: FinanceData; now: number; onUpload: () => void }) {
  const [range, setRange] = useState<SeriesRange>('1Y');
  const today = ymd(now);
  const rows = holdingRows(data);
  const gains = gainBars(data);
  const dd = drawdown(valueSeries(data.snapshots, range, today));
  const realised = realisedGain(data.txns);
  const gap = rows.map((r) => tradeGap(data, r.symbol)).find((d) => d !== null);
  const tax = taxEstimate(rows);
  const unrealised = tax.gainsNok + tax.lossesNok;
  const ddDays = dd.peakDay && dd.troughDay ? `${dd.peakDay} to ${dd.troughDay}` : undefined;
  return (
    <div className="fn-portfolio">
      <SectionHeader label="Returns" meta={<Ranges range={range} onRange={setRange} />} />
      <VsIndexes data={data} range={range} today={today} />
      <div className="fn-stats">
        <StatTile label="From peak" value={pctText(dd.currentPct)} tone={toneOf(dd.currentPct)} />
        <StatTile label={`Largest drop, ${range}`} value={pctText(dd.maxPct)} tone={toneOf(dd.maxPct)} note={ddDays} />
        <StatTile
          label="Realised"
          value={signedNok(realised.totalNok)}
          tone={toneOf(realised.totalNok)}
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
        <StatTile label="Unrealised" value={signedNok(unrealised)} tone={toneOf(unrealised)} note="Current holdings" />
        <StatTile label="Tax estimate" value={nok(tax.taxNok)} note={tax.note} />
      </div>
      <SectionHeader label="Gain per holding" />
      <BarChart
        rows={gains.map((g) => ({ key: g.symbol || g.name, label: g.symbol || g.name, value: g.gainNok }))}
        format={nok}
        label="Gain per holding in NOK"
      />
    </div>
  );
}
