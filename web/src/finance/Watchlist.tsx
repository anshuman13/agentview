import { useState } from 'react';
import { WATCH_SORTS, quotesAsOf, sparkline, watchRows, type WatchRow, type WatchSort } from '../../../shared/market';
import { showSnack } from '../codex/view';
import { loadErrorText } from '../../../shared/loadError';
import { Button, IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Row } from '../ui/Row';
import { Section } from '../ui/Section';
import { Sheet } from '../ui/Sheet';
import { cx } from '../ui/util';
import { Sparkline } from './charts';
import { addWatch, removeWatch, searchMarket, type MarketPage, type SearchHit } from './marketApi';
import { localDay } from './Portfolio';

const TOP = 5;
const num = (n: number) => n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sign = (n: number) => `${n > 0 ? '+' : ''}${num(n)}`;
const tone = (n: number | null) => cx('num fn-num', n !== null && n > 0 && 'fn-up', n !== null && n < 0 && 'fn-down');
const time = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function QuotesAsOf({ market }: { market: MarketPage }) {
  const q = quotesAsOf(market);
  return q ? <div className="fn-note fn-asof">Quotes as of {time(q.at)}, {q.session}</div> : null;
}

const HEAD: Record<WatchSort, string> = { symbol: 'Symbol', price: 'Price', day: 'Day', ytd: 'YTD', fromHigh: 'From high' };

function WatchTable({ market, rows, mine, sort, onSort, onRemove, onOpen }: {
  market: MarketPage; rows: WatchRow[]; mine: boolean; sort?: WatchSort; onSort?: (s: WatchSort) => void; onRemove?: (r: WatchRow) => void; onOpen: (symbol: string) => void;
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
                  <button type="button" className="fn-open fn-inst-name" onClick={() => onOpen(r.symbol)}>{r.symbol}</button>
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
                    {(mine || r.source !== 'holding') && <IconButton
                      size="sm"
                      icon="trash"
                      label={r.source === 'holding' ? 'Held in your portfolio' : `Remove ${r.symbol}`}
                      title={r.source === 'holding' ? 'Held in your portfolio' : undefined}
                      disabled={r.source === 'holding'}
                      onClick={() => onRemove(r)}
                    />}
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
export function WatchlistSection({ market, mine, onShowAll, onOpen }: { market: MarketPage | null; mine: boolean; onShowAll: () => void; onOpen: (symbol: string) => void }) {
  if (!market?.watchlist.length) return null;
  const rows = watchRows(market, 'symbol');
  return (
    <div>
      <Section label="Watchlist" count={rows.length} action={<Button size="sm" onClick={onShowAll}>Show all</Button>} />
      <QuotesAsOf market={market} />
      <WatchTable market={market} rows={rows.slice(0, TOP)} mine={mine} onOpen={onOpen} />
    </div>
  );
}

const errText = (e: unknown) => loadErrorText(e instanceof Error ? e.message : String(e));

// Searches IB contracts on the mini (Enter, up to 2 minutes) and adds a tapped match, which starts its backfill.
export function AddSymbolSheet({ held, onClose, onAdded }: { held: string[]; onClose: () => void; onAdded: () => void }) {
  const [text, setText] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const search = () => {
    const q = text.trim();
    if (!q || searching) return;
    setSearching(true);
    setError(null);
    searchMarket(q).then(setHits, (e) => { setHits(null); setError(errText(e)); }).finally(() => setSearching(false));
  };
  const add = (h: SearchHit) => {
    if (adding) return;
    setAdding(h.symbol);
    addWatch(h).then(
      (r) => { showSnack(r.added.length ? `Added ${h.symbol}, loading 2 years of prices` : `${h.symbol} is already on the watchlist`); onAdded(); onClose(); },
      (e) => showSnack(`Could not add ${h.symbol}: ${errText(e)}`),
    ).finally(() => setAdding(null));
  };
  return (
    <Sheet label="Add symbol" onClose={onClose} className="ui-motion">
      <h2 className="fn-sheet-title">Add symbol</h2>
      <form className="fn-search" onSubmit={(e) => { e.preventDefault(); search(); }}>
        <label className="page-search">
          <Icon name="search" small />
          <input autoFocus type="search" enterKeyHint="search" value={text} placeholder="Symbol or company" aria-label="Symbol or company" onChange={(e) => setText(e.target.value)} />
        </label>
        <Button size="sm" type="submit" disabled={!text.trim() || searching}>{searching ? 'Searching…' : 'Search'}</Button>
      </form>
      <div className="fn-hits" aria-live="polite">
        {searching ? <div className="fn-note"><Icon name="loading" spin /> Searching IB, this can take a minute</div>
          : error ? <div className="fn-note fn-bad">{error}</div>
          : hits && !hits.length ? <div className="fn-note">No matches</div>
          : hits?.map((h) => {
            const on = held.includes(h.symbol);
            return (
              <Row
                key={h.conid}
                lines={1}
                title={<><span className="fn-inst-name">{h.symbol}</span> {h.name}</>}
                meta={[h.exchange, h.secType].filter(Boolean).join(' · ')}
                state={on ? 'On watchlist' : adding === h.symbol ? 'Adding…' : undefined}
                disabled={on || !!adding}
                onClick={() => add(h)}
              />
            );
          })}
      </div>
      <div className="fn-actions">
        <Button size="sm" onClick={onClose}>Close</Button>
      </div>
    </Sheet>
  );
}

// The full Watchlist screen, sorted by a column header, with remove on rows you added.
export function WatchlistScreen({ market, mine, onBack, onChanged, onOpen }: { market: MarketPage | null; mine: boolean; onBack: () => void; onChanged: () => void; onOpen: (symbol: string) => void }) {
  const [sort, setSort] = useState<WatchSort>('symbol');
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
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
        <Button size="sm" icon="add" className="fn-watch-add" disabled={!market} onClick={() => setAdding(true)}>Add symbol</Button>
      </span>
      {adding && market && <AddSymbolSheet held={market.watchlist.map((w) => w.symbol)} onClose={() => setAdding(false)} onAdded={onChanged} />}
      {market && <QuotesAsOf market={market} />}
      {market ? (
        rows.length ? <WatchTable market={market} rows={rows} mine={mine} sort={sort} onSort={setSort} onRemove={remove} onOpen={onOpen} /> : <div className="fn-note fn-empty">No symbols on the watchlist</div>
      ) : <div className="fn-note fn-empty">Loading watchlist</div>}
    </div>
  );
}
