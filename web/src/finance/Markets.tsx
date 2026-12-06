import { syncErrorHint } from '../../../shared/finance/finance';
import { useState } from 'react';
import {
  heatStep,
  movers,
  sectorRows,
  type SectorRange,
  type WorldRow,
  type WorldSection,
  type WorldView,
} from '../../../shared/finance/world';
import { Icon } from '../ui/Icon';
import { EmptyState, Pressable, SectionHeader, Tooltip } from '../ui';
import { cx } from '../ui/util';
import { HeatLegend, Sparkline, Treemap, type HeatTile } from './charts';
import { pct } from './financeLogic';
import type { WorldPage } from './worldApi';

const digits = (n: number) => (Math.abs(n) < 10 ? 4 : 2);
const num = (n: number) =>
  n.toLocaleString('nb-NO', { minimumFractionDigits: digits(n), maximumFractionDigits: digits(n) });
const sign = (n: number) => `${n > 0 ? '+' : ''}${num(n)}`;
const tone = (n: number | null) => cx('fn-num', n !== null && n > 0 && 'fn-up', n !== null && n < 0 && 'fn-down');
const when = (t: number) =>
  new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fix2 = (n: number) => n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lastText = (r: WorldRow) => (r.last === null ? '-' : r.kind === 'rate' ? `${fix2(r.last)}%` : num(r.last));
const noData = (r: WorldRow) => (r.status === 'unavailable' ? 'No data from IB' : 'Not synced yet');
const tags = (r: WorldRow) => [r.via, r.label, r.stale && r.day && `quote from ${r.day}`].filter(Boolean).join(' · ');

function Head({ label, section: s }: { label: string; section: WorldSection }) {
  const hint = s.error && syncErrorHint(s.error);
  return (
    <>
      <SectionHeader
        label={label}
        meta={
          s.asOf ? (
            <span className="fn-note">as of {when(s.asOf)}</span>
          ) : (
            <span className="fn-note">not synced yet</span>
          )
        }
      />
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

function MacroTile({ row: r, onOpen }: { row: WorldRow; onOpen: (key: string) => void }) {
  const ok = r.status === 'ok' && r.last !== null;
  const extra = tags(r);
  return (
    <Tooltip text={r.reason ?? (extra || undefined)}>
      <Pressable type="button" className="fn-macro-tile" onClick={() => onOpen(r.key)}>
        <span className="fn-note">{r.name}</span>
        {ok ? (
          <>
            <span className="fn-num fn-macro-last">{lastText(r)}</span>
            <Tooltip text={r.dayAbs !== null ? sign(r.dayAbs) : undefined}>
              <span className={tone(r.changes.day)}>{pct(r.changes.day)}</span>
            </Tooltip>
          </>
        ) : (
          <span className="fn-note">{noData(r)}</span>
        )}
        {ok && extra && <span className="fn-note fn-macro-tag">{extra}</span>}
      </Pressable>
    </Tooltip>
  );
}

export function MacroStrip({ section, onOpen }: { section: WorldSection; onOpen: (key: string) => void }) {
  return (
    <div>
      <Head label="Macro" section={section} />
      <div className="fn-macro">
        {section.rows.map((r) => (
          <MacroTile key={r.key} row={r} onOpen={onOpen} />
        ))}
      </div>
    </div>
  );
}

function IndexRow({ row: r, onOpen }: { row: WorldRow; onOpen: (key: string) => void }) {
  const extra = tags(r);
  const c = r.changes;
  return (
    <tr>
      <td className="fn-inst">
        <Pressable type="button" className="fn-open fn-inst-name" onClick={() => onOpen(r.key)}>
          {r.name}
        </Pressable>
        {extra && <span className="fn-note">{extra}</span>}
      </td>
      {r.status === 'ok' && r.last !== null ? (
        <>
          <td className="num fn-num">{lastText(r)}</td>
          <td className={cx('num', tone(c.day))}>{pct(c.day)}</td>
          <td className={cx('num', tone(c.m1))}>{pct(c.m1)}</td>
          <td className={cx('num', tone(c.ytd))}>{pct(c.ytd)}</td>
          <td className={cx('num', tone(c.y1))}>{pct(c.y1)}</td>
          <td className="num">
            <Sparkline closes={r.spark.closes} up={r.spark.up} />
          </td>
        </>
      ) : (
        <td colSpan={6} className="fn-note">
          {noData(r)}
          {r.reason && <span className="fn-gain-pct"> ({r.reason})</span>}
        </td>
      )}
    </tr>
  );
}

export function RegionSection({
  name,
  section,
  onOpen,
}: {
  name: string;
  section: WorldSection;
  onOpen: (key: string) => void;
}) {
  if (!section.rows.length) return null;
  return (
    <div>
      <Head label={name} section={section} />
      <div className="fn-table-wrap">
        <table className="fn-table fn-indexes">
          <thead>
            <tr>
              <th>Index</th>
              <th className="num">Last</th>
              <th className="num">Day</th>
              <th className="num">1M</th>
              <th className="num">YTD</th>
              <th className="num">1Y</th>
              <th className="num">3 months</th>
            </tr>
          </thead>
          <tbody>
            {section.rows.map((r) => (
              <IndexRow key={r.key} row={r} onOpen={onOpen} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const COMPANIES_PREF = 'av.finance.companies';
type CompaniesView = 'heatmap' | 'table';

const readCompaniesView = (): CompaniesView => {
  try {
    return localStorage.getItem(COMPANIES_PREF) === 'table' ? 'table' : 'heatmap';
  } catch {
    return 'heatmap';
  }
};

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
          {rows.map((r) => {
            const extra = tags(r);
            return (
              <tr key={r.key}>
                <td className="fn-inst">
                  <Pressable type="button" className="fn-open fn-inst-name" onClick={() => onOpen(r.key)}>
                    {r.name}
                  </Pressable>
                  {extra && <span className="fn-note">{extra}</span>}
                </td>
                <td>{r.country}</td>
                {r.status === 'ok' && r.last !== null ? (
                  <>
                    <td className="num fn-num">{capText(r.cap)}</td>
                    <td className="num fn-num">
                      {num(r.last)} <span className="fn-note">{r.currency}</span>
                    </td>
                    <td className={cx('num', tone(r.changes.day))}>{pct(r.changes.day)}</td>
                    <td className={cx('num', tone(r.changes.ytd))}>{pct(r.changes.ytd)}</td>
                  </>
                ) : (
                  <td colSpan={4} className="fn-note">
                    {noData(r)}
                    {r.reason && <span className="fn-gain-pct"> ({r.reason})</span>}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function CompaniesSection({
  section,
  onOpen,
}: {
  section: WorldView['companies'];
  onOpen: (key: string) => void;
}) {
  const [view, setView] = useState(readCompaniesView);
  const pick = (v: CompaniesView) => {
    setView(v);
    try {
      localStorage.setItem(COMPANIES_PREF, v);
    } catch {}
  };
  const rows = byCap(section.rows);
  const sized = rows.filter((r) => r.status === 'ok' && r.cap !== null);
  const notSized = rows.length - sized.length;
  return (
    <div>
      <Head label="Biggest companies" section={section} />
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
        <CompanyTable rows={rows} onOpen={onOpen} />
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
            Size: shares outstanding as of {shortDate(section.sharesAsOf)}
            {notSized > 0 && ` · ${notSized} not sized`}
          </span>
        </div>
      )}
    </div>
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
  onOpen,
}: {
  section: WorldView['companies'];
  watchlist: WorldRow[];
  onOpen: (key: string) => void;
}) {
  const m = movers({ companies: section }, 5, watchlist);
  return (
    <div>
      <Head label="Movers" section={section} />
      <div className="fn-movers">
        <MoverList label="Top gainers" rows={m.gainers} onOpen={onOpen} />
        <MoverList label="Top losers" rows={m.losers} onOpen={onOpen} />
      </div>
    </div>
  );
}

const SECTOR_RANGES: [SectorRange, string][] = [
  ['day', 'Day'],
  ['m1', '1M'],
  ['ytd', 'YTD'],
];

export function SectorsSection({ section, onOpen }: { section: WorldSection; onOpen: (key: string) => void }) {
  const [range, setRange] = useState<SectorRange>('day');
  const rows = sectorRows({ sectors: section }, range);
  const max = Math.max(...rows.map((r) => Math.abs(r.value ?? 0)), 0.01);
  return (
    <div>
      <Head label="US sectors" section={section} />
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
    </div>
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
  return (
    <>
      <MacroStrip section={world.macro} onOpen={onOpen} />
      {world.regions.map((r) => (
        <RegionSection key={r.name} name={r.name} section={r} onOpen={onOpen} />
      ))}
      <CompaniesSection section={world.companies} onOpen={onOpen} />
      <MoversSection section={world.companies} watchlist={watchlist} onOpen={onOpen} />
      <SectorsSection section={world.sectors} onOpen={onOpen} />
    </>
  );
}
