import { syncErrorHint } from '../../../shared/finance/finance';
import { useState } from 'react';
import {
  heatStep,
  movers,
  noDataText,
  sectorRows,
  type SectorRange,
  type WorldRow,
  type WorldSection,
  type WorldView,
} from '../../../shared/finance/world';
import { Icon } from '../ui/Icon';
import { EmptyState, Pressable, SectionHeader, SegmentedControl, Tooltip } from '../ui';
import { cx, readFlag, readText, saveFlag, saveText } from '../ui/util';
import { HeatLegend, Sparkline, Treemap, type HeatTile } from './charts';
import { newestAsOf, ownAsOf, pct } from './financeLogic';
import type { WorldPage } from './worldApi';

const digits = (n: number) => (Math.abs(n) < 10 ? 4 : 2);
const num = (n: number) =>
  n.toLocaleString('nb-NO', { minimumFractionDigits: digits(n), maximumFractionDigits: digits(n) });
const sign = (n: number) => `${n > 0 ? '+' : ''}${num(n)}`;
const tone = (n: number | null) => cx('fn-num', n !== null && n > 0 && 'fn-up', n !== null && n < 0 && 'fn-down');
export const when = (t: number) =>
  new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fix2 = (n: number) => n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lastText = (r: WorldRow) => (r.last === null ? '-' : r.kind === 'rate' ? `${fix2(r.last)}%` : num(r.last));
const noDataLine = (r: WorldRow) => noDataText(r.status, r.reason);
const tags = (r: WorldRow) => [r.via, r.label, r.stale && r.day && `quote from ${r.day}`].filter(Boolean).join(' · ');

// The page header's "as of": the newest of the sections' times.
export const marketsAsOf = (w: WorldView) =>
  newestAsOf([w.macro, ...w.regions, w.companies, w.sectors].map((s) => s.asOf));

const hasData = (r: WorldRow) => r.status === 'ok' && r.last !== null;

type Fold = { open: boolean; onToggle: () => void };

// A section folded closed by default, its state remembered per device.
function useFold(key: string): Fold {
  const [open, setOpen] = useState(() => readFlag(key, false));
  return {
    open,
    onToggle: () => {
      saveFlag(key, !open);
      setOpen(!open);
    },
  };
}

// at is the page header's "as of"; a section names its own time only when it is more than an hour from it.
function Head({
  label,
  section: s,
  at,
  count,
  fold,
}: {
  label: string;
  section: WorldSection;
  at: number | null;
  count?: number;
  fold?: Fold;
}) {
  const hint = s.error && syncErrorHint(s.error);
  const meta = !s.asOf ? (
    <span className="fn-note">not synced yet</span>
  ) : ownAsOf(s.asOf, at) ? (
    <span className="fn-note">as of {when(s.asOf)}</span>
  ) : undefined;
  return (
    <>
      <SectionHeader label={label} count={count} meta={meta} open={fold?.open} onToggle={fold?.onToggle} />
      {s.error && (
        <div className="fn-error" role="alert">
          <Icon name="error" />
          <span>
            Last sync failed: {s.error}
            {hint && <>. {hint}</>}
          </span>
        </div>
      )}
    </>
  );
}

// Rows with no data stay out of a table and are named in one muted line; the tooltip gives each reason.
function NoDataLine({ rows }: { rows: WorldRow[] }) {
  if (!rows.length) return null;
  return (
    <Tooltip text={rows.map((r) => `${r.name}: ${noDataLine(r)}`).join(' · ')}>
      <Pressable type="button" className="fn-note fn-nodata">
        No data: {rows.map((r) => r.name).join(', ')}
      </Pressable>
    </Tooltip>
  );
}

function MacroRow({ row: r, onOpen }: { row: WorldRow; onOpen: (key: string) => void }) {
  const tip = [tags(r), r.dayAbs !== null && `Day ${sign(r.dayAbs)}`].filter(Boolean).join(' · ');
  return (
    <Tooltip text={tip || undefined}>
      <Pressable type="button" className="fn-macro-row" onClick={() => onOpen(r.key)}>
        <span className="fn-macro-name">{r.name}</span>
        <span className="fn-num fn-macro-last">{lastText(r)}</span>
        <span className={cx('num', tone(r.changes.day))}>{pct(r.changes.day)}</span>
      </Pressable>
    </Tooltip>
  );
}

export function MacroStrip({
  section,
  at,
  onOpen,
}: {
  section: WorldSection;
  at: number | null;
  onOpen: (key: string) => void;
}) {
  return (
    <div>
      <Head label="Macro" section={section} at={at} />
      <div className="fn-macro">
        {section.rows.filter(hasData).map((r) => (
          <MacroRow key={r.key} row={r} onOpen={onOpen} />
        ))}
      </div>
      <NoDataLine rows={section.rows.filter((r) => !hasData(r))} />
    </div>
  );
}

// 1M and 1Y are left out of the table; the name's tooltip carries them with the source tags.
function IndexRow({ row: r, onOpen }: { row: WorldRow; onOpen: (key: string) => void }) {
  const c = r.changes;
  const tip = [`1M ${pct(c.m1)} · 1Y ${pct(c.y1)}`, tags(r)].filter(Boolean).join(' · ');
  return (
    <tr>
      <td className="fn-inst">
        <Tooltip text={tip}>
          <Pressable type="button" className="fn-open fn-inst-name" onClick={() => onOpen(r.key)}>
            {r.name}
          </Pressable>
        </Tooltip>
      </td>
      <td className="num fn-num">{lastText(r)}</td>
      <td className={cx('num', tone(c.day))}>{pct(c.day)}</td>
      <td className={cx('num', tone(c.ytd))}>{pct(c.ytd)}</td>
      <td className="num fn-col-spark">
        <Sparkline closes={r.spark.closes} up={r.spark.up} />
      </td>
    </tr>
  );
}

const REGION_PREF = 'av.finance.region';

// Indexes: one table, the region picked in a segmented control (remembered per device).
export function IndexesSection({
  regions,
  at,
  onOpen,
}: {
  regions: WorldView['regions'];
  at: number | null;
  onOpen: (key: string) => void;
}) {
  const shown = regions.filter((r) => r.rows.length);
  const [pick, setPick] = useState(() => readText(REGION_PREF) ?? '');
  const region = shown.find((r) => r.name === pick) ?? shown[0];
  if (!region) return null;
  const choose = (v: string) => {
    setPick(v);
    saveText(REGION_PREF, v);
  };
  const rows = region.rows.filter(hasData);
  return (
    <div>
      <Head label="Indexes" section={region} at={at} />
      <SegmentedControl
        label="Region"
        className="fn-region"
        options={shown.map((r) => ({ value: r.name, label: r.name }))}
        value={region.name}
        onChange={choose}
      />
      {rows.length > 0 && (
        <div className="fn-table-wrap fn-regions-wrap">
          <table className="fn-table fn-indexes fn-regions">
            <thead>
              <tr>
                <th>Index</th>
                <th className="num">Last</th>
                <th className="num">Day</th>
                <th className="num">YTD</th>
                <th className="num fn-col-spark">3 months</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <IndexRow key={r.key} row={r} onOpen={onOpen} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <NoDataLine rows={region.rows.filter((r) => !hasData(r))} />
    </div>
  );
}

const COMPANIES_PREF = 'av.finance.companies';
type CompaniesView = 'heatmap' | 'table';

const readCompaniesView = (): CompaniesView => (readText(COMPANIES_PREF) === 'table' ? 'table' : 'heatmap');

const capText = (n: number | null) =>
  n === null
    ? '-'
    : n >= 1e12
      ? `$${(n / 1e12).toLocaleString('nb-NO', { maximumFractionDigits: 2 })}T`
      : `$${Math.round(n / 1e9).toLocaleString('nb-NO')}B`;
const byCap = (rows: WorldRow[]) => [...rows].sort((a, b) => (b.cap ?? -1) - (a.cap ?? -1));
const shortDate = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

const heatTile = (r: WorldRow): HeatTile => ({
  key: r.key,
  value: r.cap ?? 0,
  symbol: r.symbol,
  pct: pct(r.changes.day),
  step: heatStep(r.changes.day),
  title: `${r.name}: ${r.last === null ? '-' : `${num(r.last)} ${r.currency}`}, ${pct(r.changes.day)}`,
});

function CompanyTable({ rows, onOpen }: { rows: WorldRow[]; onOpen: (key: string) => void }) {
  return (
    <div className="fn-table-wrap">
      <table className="fn-table fn-indexes fn-companies">
        <thead>
          <tr>
            <th>Company</th>
            <th>Country</th>
            <th className="num">Market cap</th>
            <th className="num">Last</th>
            <th className="num">Day</th>
            <th className="num">YTD</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="fn-inst">
                <Tooltip text={tags(r) || undefined}>
                  <Pressable type="button" className="fn-open fn-inst-name" onClick={() => onOpen(r.key)}>
                    {r.name}
                  </Pressable>
                </Tooltip>
              </td>
              <td>{r.country}</td>
              <td className="num fn-num">{capText(r.cap)}</td>
              <td className="num fn-num">
                {r.last === null ? '-' : num(r.last)} <span className="fn-note">{r.currency}</span>
              </td>
              <td className={cx('num', tone(r.changes.day))}>{pct(r.changes.day)}</td>
              <td className={cx('num', tone(r.changes.ytd))}>{pct(r.changes.ytd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CompaniesSection({
  section,
  at,
  onOpen,
}: {
  section: WorldView['companies'];
  at: number | null;
  onOpen: (key: string) => void;
}) {
  const fold = useFold('av.finance.open.companies');
  const [view, setView] = useState(readCompaniesView);
  const pick = (v: CompaniesView) => {
    setView(v);
    saveText(COMPANIES_PREF, v);
  };
  const rows = byCap(section.rows);
  const sized = rows.filter((r) => r.status === 'ok' && r.cap !== null);
  const notSized = rows.length - sized.length;
  return (
    <div>
      <Head label="Biggest companies" section={section} at={at} count={rows.length} fold={fold} />
      {fold.open && (
        <CompaniesBody
          rows={rows}
          sized={sized}
          notSized={notSized}
          sharesAsOf={section.sharesAsOf}
          view={view}
          pick={pick}
          onOpen={onOpen}
        />
      )}
    </div>
  );
}

function CompaniesBody({
  rows,
  sized,
  notSized,
  sharesAsOf,
  view,
  pick,
  onOpen,
}: {
  rows: WorldRow[];
  sized: WorldRow[];
  notSized: number;
  sharesAsOf: string;
  view: CompaniesView;
  pick: (v: CompaniesView) => void;
  onOpen: (key: string) => void;
}) {
  return (
    <>
      <div className="view-seg fn-heat-views" role="radiogroup" aria-label="Biggest companies view">
        {(['heatmap', 'table'] as const).map((v) => (
          <Pressable
            key={v}
            type="button"
            role="radio"
            aria-checked={view === v}
            className={view === v ? 'on' : ''}
            onClick={() => pick(v)}
          >
            {v === 'heatmap' ? 'Heatmap' : 'Table'}
          </Pressable>
        ))}
      </div>
      {view === 'table' ? (
        <>
          <CompanyTable rows={rows.filter(hasData)} onOpen={onOpen} />
          <NoDataLine rows={rows.filter((r) => !hasData(r))} />
        </>
      ) : (
        <div className="fn-heat">
          <HeatLegend />
          {sized.length ? (
            <Treemap
              tiles={sized.map(heatTile)}
              label="Biggest companies by market cap, coloured by day change"
              onOpen={onOpen}
            />
          ) : (
            <EmptyState look="line" title="No market caps yet" />
          )}
          <span className="fn-note">
            Size: shares outstanding as of {shortDate(sharesAsOf)}
            {notSized > 0 && ` · ${notSized} not sized`}
          </span>
        </div>
      )}
    </>
  );
}

function MoverList({ label, rows, onOpen }: { label: string; rows: WorldRow[]; onOpen: (key: string) => void }) {
  return (
    <div className="fn-movers-col">
      <span className="fn-note">{label}</span>
      {rows.length ? (
        <table className="fn-table fn-indexes">
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="fn-inst">
                  <Tooltip text={r.name}>
                    <Pressable type="button" className="fn-open fn-inst-name" onClick={() => onOpen(r.key)}>
                      {r.symbol}
                    </Pressable>
                  </Tooltip>
                </td>
                <td className="num fn-num">
                  {r.last === null ? '-' : num(r.last)} <span className="fn-note">{r.currency}</span>
                </td>
                <td className={cx('num', tone(r.changes.day))}>{pct(r.changes.day)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <span className="fn-note">None</span>
      )}
    </div>
  );
}

export function MoversSection({
  section,
  watchlist,
  at,
  onOpen,
}: {
  section: WorldView['companies'];
  watchlist: WorldRow[];
  at: number | null;
  onOpen: (key: string) => void;
}) {
  const fold = useFold('av.finance.open.movers');
  const m = movers({ companies: section }, 5, watchlist);
  return (
    <div>
      <Head label="Movers" section={section} at={at} count={m.gainers.length + m.losers.length} fold={fold} />
      {fold.open && (
        <div className="fn-movers">
          <MoverList label="Top gainers" rows={m.gainers} onOpen={onOpen} />
          <MoverList label="Top losers" rows={m.losers} onOpen={onOpen} />
        </div>
      )}
    </div>
  );
}

const SECTOR_RANGES: [SectorRange, string][] = [
  ['day', 'Day'],
  ['m1', '1M'],
  ['ytd', 'YTD'],
];

export function SectorsSection({
  section,
  at,
  onOpen,
}: {
  section: WorldSection;
  at: number | null;
  onOpen: (key: string) => void;
}) {
  const fold = useFold('av.finance.open.sectors');
  const [range, setRange] = useState<SectorRange>('day');
  const rows = sectorRows({ sectors: section }, range);
  return (
    <div>
      <Head label="US sectors" section={section} at={at} count={rows.length} fold={fold} />
      {fold.open && <SectorBars rows={rows} range={range} setRange={setRange} onOpen={onOpen} />}
    </div>
  );
}

function SectorBars({
  rows,
  range,
  setRange,
  onOpen,
}: {
  rows: ReturnType<typeof sectorRows>;
  range: SectorRange;
  setRange: (r: SectorRange) => void;
  onOpen: (key: string) => void;
}) {
  const max = Math.max(...rows.map((r) => Math.abs(r.value ?? 0)), 0.01);
  return (
    <>
      <div className="view-seg fn-heat-views" role="radiogroup" aria-label="Sector change range">
        {SECTOR_RANGES.map(([v, label]) => (
          <Pressable
            key={v}
            type="button"
            role="radio"
            aria-checked={range === v}
            className={range === v ? 'on' : ''}
            onClick={() => setRange(v)}
          >
            {label}
          </Pressable>
        ))}
      </div>
      <div className="fn-sectors">
        {rows.map((r) => {
          const w = r.value === null ? 0 : (Math.abs(r.value) / max) * 50;
          return (
            <Tooltip key={r.key} text={`${r.name} (${r.symbol})`}>
              <Pressable type="button" className="fn-sector" onClick={() => onOpen(r.key)}>
                <span className="fn-sector-name">{r.name}</span>
                <span className="fn-sector-track">
                  {r.value !== null && (
                    <span
                      className={cx('fn-sector-bar', r.value < 0 ? 'fn-sector-loss' : 'fn-sector-gain')}
                      style={r.value < 0 ? { right: '50%', width: `${w}%` } : { left: '50%', width: `${w}%` }}
                    />
                  )}
                </span>
                <span className={cx('num', tone(r.value))}>{pct(r.value)}</span>
              </Pressable>
            </Tooltip>
          );
        })}
      </div>
    </>
  );
}

export function Markets({
  world,
  error,
  watchlist = [],
  onOpen,
}: {
  world: WorldPage | null;
  error: string | null;
  watchlist?: WorldRow[];
  onOpen: (key: string) => void;
}) {
  if (!world)
    return error ? (
      <div>
        <SectionHeader label="Markets" />
        <div className="fn-error" role="alert">
          <Icon name="error" />
          <span>Could not load markets: {error}</span>
        </div>
      </div>
    ) : null;
  const at = marketsAsOf(world);
  return (
    <>
      <MacroStrip section={world.macro} at={at} onOpen={onOpen} />
      <IndexesSection regions={world.regions} at={at} onOpen={onOpen} />
      <CompaniesSection section={world.companies} at={at} onOpen={onOpen} />
      <MoversSection section={world.companies} watchlist={watchlist} at={at} onOpen={onOpen} />
      <SectorsSection section={world.sectors} at={at} onOpen={onOpen} />
    </>
  );
}
