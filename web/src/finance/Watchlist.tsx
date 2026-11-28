import { useState } from 'react';
import { WATCH_SORTS, sparkline, watchRows, type WatchRow, type WatchSort } from '../../../shared/market';
import { showSnack } from '../codex/view';
import { loadErrorText } from '../../../shared/loadError';
import { Button, IconButton } from '../ui/Button';
import { Section } from '../ui/Section';
import { cx } from '../ui/util';
import { Sparkline } from './charts';
import { removeWatch, type MarketPage } from './marketApi';
import { localDay } from './Portfolio';

const TOP = 5;
const num = (n: number) => n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sign = (n: number) => `${n > 0 ? '+' : ''}${num(n)}`;
const tone = (n: number | null) => cx('num fn-num', n !== null && n > 0 && 'fn-up', n !== null && n < 0 && 'fn-down');
const HEAD: Record<WatchSort, string> = { symbol: 'Symbol', price: 'Price', day: 'Day', ytd: 'YTD', fromHigh: 'From high' };

function WatchTable({ market, rows, sort, onSort, onRemove }: {
  market: MarketPage; rows: WatchRow[]; sort?: WatchSort; onSort?: (s: WatchSort) => void; onRemove?: (r: WatchRow) => void;
}) {
  const today = localDay(Date.now());
  const head = (s: WatchSort) => (
    <th key={s} className={cx(s !== 'symbol' && 'num')} aria-sort={sort === s ? (s === 'symbol' ? 'ascending' : 'descending') : undefined}>
      {onSort ? <button type="button" className="fn-sort" onClick={() => onSort(s)}>{HEAD[s]}</button> : HEAD[s]}
    </th>
  );
  return (
    <div className="fn-table-wrap">
      <table className="fn-table fn-watch">
        <thead>
          <tr>
            {WATCH_SORTS.map(head)}
            <th className="num">3 months</th>
            {onRemove && <th><span className="sr-only">Remove</span></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const sp = sparkline(market.closes[r.symbol] ?? [], today);
            return (
              <tr key={r.symbol}>
                <td className="fn-inst">
                  <span className="fn-inst-name">{r.symbol}</span>
                  {r.name && r.name !== r.symbol && <span className="fn-note">{r.name}</span>}
                </td>
                <td className="num fn-num">{r.last !== null ? num(r.last) : '-'}</td>
                <td className={tone(r.dayAbs)}>
                  {r.dayAbs !== null ? sign(r.dayAbs) : '-'}
                  {r.dayPct !== null && <span className="fn-gain-pct"> {sign(r.dayPct)}%</span>}
                </td>
                <td className={tone(r.ytdPct)}>{r.ytdPct !== null ? `${sign(r.ytdPct)}%` : '-'}</td>
                <td className={tone(r.fromHighPct)}>{r.fromHighPct !== null ? `${sign(r.fromHighPct)}%` : '-'}</td>
                <td className="num"><Sparkline closes={sp.closes} up={sp.up} /></td>
                {onRemove && (
                  <td className="num">
                    <IconButton
                      size="sm"
                      icon="trash"
                      label={r.source === 'holding' ? 'Held in your portfolio' : `Remove ${r.symbol}`}
                      title={r.source === 'holding' ? 'Held in your portfolio' : undefined}
                      disabled={r.source === 'holding'}
                      onClick={() => onRemove(r)}
                    />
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

// The Finance page's Watchlist section: the first rows by symbol and Show all.
export function WatchlistSection({ market, onShowAll }: { market: MarketPage | null; onShowAll: () => void }) {
  if (!market?.watchlist.length) return null;
  const rows = watchRows(market, 'symbol');
  return (
    <div>
      <Section label="Watchlist" count={rows.length} action={<Button size="sm" onClick={onShowAll}>Show all</Button>} />
      <WatchTable market={market} rows={rows.slice(0, TOP)} />
    </div>
  );
}

// The full Watchlist screen, sorted by a column header, with remove on rows you added.
export function WatchlistScreen({ market, onBack, onChanged }: { market: MarketPage | null; onBack: () => void; onChanged: () => void }) {
  const [sort, setSort] = useState<WatchSort>('symbol');
  const [busy, setBusy] = useState<string | null>(null);
  const remove = (r: WatchRow) => {
    if (busy) return;
    setBusy(r.symbol);
    removeWatch(r.symbol).then(
      () => { showSnack(`Removed ${r.symbol}`); onChanged(); },
      (e) => showSnack(`Could not remove ${r.symbol}: ${loadErrorText(e instanceof Error ? e.message : String(e))}`),
    ).finally(() => setBusy(null));
  };
  const rows = market ? watchRows(market, sort) : [];
  return (
    <div className="fn-watch-screen">
      <span className="fn-head-top fn-watch-top">
        <IconButton size="sm" icon="arrow-left" label="Back" onClick={onBack} />
        <span className="fn-head-label">Watchlist</span>
      </span>
      {market ? (
        rows.length ? <WatchTable market={market} rows={rows} sort={sort} onSort={setSort} onRemove={remove} /> : <div className="fn-note fn-empty">No symbols on the watchlist</div>
      ) : <div className="fn-note fn-empty">Loading watchlist</div>}
    </div>
  );
}
