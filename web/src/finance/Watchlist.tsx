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
import { EmptyState, Button, IconButton, SectionHeader, SegmentedControl, toast } from '../ui';
import { Sparkline } from '../ui';
import { removeWatch, type MarketPage } from './marketApi';
import { AddSymbolSheet } from './SearchSheet';
import { errText, ymd } from '../../../shared/util';
import { Rows, ValueRow } from './Rows';

const num = (n: number) => n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sign = (n: number) => `${n > 0 ? '+' : ''}${num(n)}`;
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

function WatchRows({
  market,
  rows,
  mine,
  onRemove,
  onOpen,
}: {
  market: MarketPage;
  rows: WatchRow[];
  mine: boolean;
  onRemove: (r: WatchRow) => void;
  onOpen: (symbol: string) => void;
}) {
  const today = ymd(Date.now());
  const pctText = (n: number | null) => (n === null ? '-' : `${sign(n)}%`);
  return (
    <Rows label="Watchlist">
      {rows.map((r) => {
        const sp = sparkline(market.closes[r.symbol] ?? [], today);
        return (
          <ValueRow
            key={r.symbol}
            label={r.symbol}
            meta={r.name && r.name !== r.symbol ? r.name : undefined}
            tip={[r.name || r.symbol, `YTD ${pctText(r.ytdPct)}`, `from high ${pctText(r.fromHighPct)}`].join(' · ')}
            chart={<Sparkline closes={sp.closes} up={sp.up} />}
            value={r.last !== null ? num(r.last) : '-'}
            change={r.dayAbs === null ? '-' : `${sign(r.dayAbs)}${r.dayPct === null ? '' : ` ${sign(r.dayPct)}%`}`}
            tone={r.dayAbs}
            actions={
              mine || r.source !== 'holding' ? (
                <IconButton
                  icon="trash"
                  label={r.source === 'holding' ? 'Held in your portfolio' : `Remove ${r.symbol}`}
                  disabled={r.source === 'holding'}
                  onClick={() => onRemove(r)}
                />
              ) : undefined
            }
            onClick={() => onOpen(r.symbol)}
          />
        );
      })}
    </Rows>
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
      {market && rows.length > 1 && (
        <SegmentedControl
          label="Sort watchlist"
          className="fn-region"
          options={WATCH_SORTS.map((v) => ({ value: v, label: HEAD[v] }))}
          value={sort}
          onChange={setSort}
        />
      )}
      {market ? (
        rows.length ? (
          <WatchRows market={market} rows={rows} mine={mine} onRemove={remove} onOpen={onOpen} />
        ) : (
          <EmptyState look="line" title="No symbols on the watchlist" />
        )
      ) : (
        <EmptyState look="line" title="Loading watchlist" />
      )}
    </div>
  );
}
