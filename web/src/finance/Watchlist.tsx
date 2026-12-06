import { useState } from 'react';
import {
  WATCH_SORTS,
  quotesAsOf,
  sparkline,
  watchRows,
  type WatchRow,
  type WatchSort,
} from '../../../shared/finance/market';

import { loadErrorText } from '../../../shared/chat/loadError';
import { EmptyState, Button, IconButton, Pressable, SectionHeader, toast, Tooltip } from '../ui';
import { cx } from '../ui/util';
import { Sparkline } from './charts';
import { removeWatch, type MarketPage } from './marketApi';
import { AddSymbolSheet } from './SearchSheet';
import { errText, ymd } from '../../../shared/util';

const num = (n: number) => n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sign = (n: number) => `${n > 0 ? '+' : ''}${num(n)}`;
const tone = (n: number | null) => cx('num fn-num', n !== null && n > 0 && 'fn-up', n !== null && n < 0 && 'fn-down');
const time = (t: number) =>
  new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function QuotesAsOf({ market }: { market: MarketPage }) {
  const q = quotesAsOf(market);
  return q ? (
    <div className="fn-note fn-asof">
      Quotes as of {time(q.at)}, {q.session}
    </div>
  ) : null;
}

const HEAD: Record<WatchSort, string> = {
  symbol: 'Symbol',
  price: 'Price',
  day: 'Day',
  ytd: 'YTD',
  fromHigh: 'From high',
};

function WatchTable({
  market,
  rows,
  mine,
  sort,
  onSort,
  onRemove,
  onOpen,
}: {
  market: MarketPage;
  rows: WatchRow[];
  mine: boolean;
  sort?: WatchSort;
  onSort?: (s: WatchSort) => void;
  onRemove?: (r: WatchRow) => void;
  onOpen: (symbol: string) => void;
}) {
  const today = ymd(Date.now());
  const head = (s: WatchSort) => (
    <th
      key={s}
      className={cx(s !== 'symbol' && 'num')}
      aria-sort={sort === s ? (s === 'symbol' ? 'ascending' : 'descending') : undefined}
    >
      {onSort ? (
        <Pressable type="button" className="fn-sort" onClick={() => onSort(s)}>
          {HEAD[s]}
        </Pressable>
      ) : (
        HEAD[s]
      )}
    </th>
  );
  return (
    <div className="fn-table-wrap">
      <table className="fn-table fn-watch">
        <thead>
          <tr>
            {WATCH_SORTS.map(head)}
            <th className="num">3 months</th>
            {onRemove && (
              <th>
                <span className="sr-only">Remove</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const sp = sparkline(market.closes[r.symbol] ?? [], today);
            return (
              <tr key={r.symbol}>
                <td className="fn-inst">
                  <Pressable type="button" className="fn-open fn-inst-name" onClick={() => onOpen(r.symbol)}>
                    {r.symbol}
                  </Pressable>
                  {r.name && r.name !== r.symbol && (
                    <Tooltip text={r.name} whenTruncated describe={false}>
                      <span className="fn-note fn-watch-name">{r.name}</span>
                    </Tooltip>
                  )}
                </td>
                <td className="num fn-num">{r.last !== null ? num(r.last) : '-'}</td>
                <td className={cx(tone(r.dayAbs), 'fn-watch-day')}>
                  {r.dayAbs !== null ? sign(r.dayAbs) : '-'}
                  {r.dayPct !== null && <span className="fn-gain-pct">{sign(r.dayPct)}%</span>}
                </td>
                <td className={tone(r.ytdPct)}>{r.ytdPct !== null ? `${sign(r.ytdPct)}%` : '-'}</td>
                <td className={tone(r.fromHighPct)}>{r.fromHighPct !== null ? `${sign(r.fromHighPct)}%` : '-'}</td>
                <td className="num">
                  <Sparkline closes={sp.closes} up={sp.up} />
                </td>
                {onRemove && (
                  <td className="num">
                    {(mine || r.source !== 'holding') && (
                      <IconButton
                        icon="trash"
                        label={r.source === 'holding' ? 'Held in your portfolio' : `Remove ${r.symbol}`}
                        disabled={r.source === 'holding'}
                        onClick={() => onRemove(r)}
                      />
                    )}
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

// The Watchlist view, sorted by a column header, with remove on rows you added.
export function WatchlistScreen({
  market,
  mine,
  onChanged,
  onOpen,
}: {
  market: MarketPage | null;
  mine: boolean;
  onChanged: () => void;
  onOpen: (symbol: string) => void;
}) {
  const [sort, setSort] = useState<WatchSort>('symbol');
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const remove = (r: WatchRow) => {
    if (busy) return;
    setBusy(r.symbol);
    removeWatch(r.symbol)
      .then(
        () => {
          toast(`Removed ${r.symbol}`);
          onChanged();
        },
        (e) => toast(`Could not remove ${r.symbol}: ${loadErrorText(errText(e))}`),
      )
      .finally(() => setBusy(null));
  };
  const rows = market ? watchRows(market, sort) : [];
  return (
    <div className="fn-watch-screen">
      <SectionHeader
        label="Watchlist"
        count={market?.watchlist.length}
        meta={
          <Button small icon="add" className="fn-watch-add" disabled={!market} onClick={() => setAdding(true)}>
            Add symbol
          </Button>
        }
      />
      {adding && market && (
        <AddSymbolSheet
          held={market.watchlist.map((w) => w.symbol)}
          onClose={() => setAdding(false)}
          onAdded={onChanged}
        />
      )}
      {market && <QuotesAsOf market={market} />}
      {market ? (
        rows.length ? (
          <WatchTable
            market={market}
            rows={rows}
            mine={mine}
            sort={sort}
            onSort={setSort}
            onRemove={remove}
            onOpen={onOpen}
          />
        ) : (
          <EmptyState look="line" title="No symbols on the watchlist" />
        )
      ) : (
        <EmptyState look="line" title="Loading watchlist" />
      )}
    </div>
  );
}
