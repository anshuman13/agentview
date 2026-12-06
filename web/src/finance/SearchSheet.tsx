import { useEffect, useState, type ReactNode } from 'react';
import type { Opened } from '../../../shared/finance/world';
import { loadErrorText } from '../../../shared/chat/loadError';
import { errText } from '../../../shared/util';

import { Dialog, Button, ListRow, SectionHeader, TextField, toast } from '../ui';
import { Icon } from '../ui/Icon';
import { addWatch, searchMarket, type SearchHit } from './marketApi';
import { fetchOpened, openInstrument } from './worldApi';

const loadError = (e: unknown) => loadErrorText(errText(e));
const meta = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ');

// The search box and its IB matches: one search_contracts query on the mini per Search press (up to 2 minutes).
function HitSearch({
  title,
  label,
  onClose,
  hit,
  children,
}: {
  title: string;
  label: string;
  onClose: () => void;
  hit: (h: SearchHit) => ReactNode;
  children?: ReactNode;
}) {
  const [text, setText] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const search = () => {
    const q = text.trim();
    if (!q || searching) return;
    setSearching(true);
    setError(null);
    searchMarket(q)
      .then(setHits, (e) => {
        setHits(null);
        setError(loadError(e));
      })
      .finally(() => setSearching(false));
  };
  return (
    <Dialog bare title={title} onClose={onClose}>
      <h2 className="fn-sheet-title">{title}</h2>
      <form
        className="fn-search"
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <label className="page-search">
          <Icon name="search" small />
          <TextField
            bare
            autoFocus
            type="search"
            enterKeyHint="search"
            value={text}
            placeholder={label}
            aria-label={label}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <Button small type="submit" disabled={!text.trim() || searching}>
          {searching ? 'Searching…' : 'Search'}
        </Button>
      </form>
      <div className="fn-hits" aria-live="polite">
        {searching ? (
          <div className="fn-note">
            <Icon name="loading" spin /> Searching IB, this can take a minute
          </div>
        ) : error ? (
          <div className="fn-note fn-bad">{error}</div>
        ) : hits && !hits.length ? (
          <div className="fn-note">No matches</div>
        ) : hits ? (
          hits.map(hit)
        ) : (
          children
        )}
      </div>
      <div className="fn-actions">
        <Button small onClick={onClose}>
          Close
        </Button>
      </div>
    </Dialog>
  );
}

// Finance header search: a tapped match opens its detail page while the server backfills it; the last 10 opened sit under the box.
export function SearchSheet({ onClose, onOpen }: { onClose: () => void; onOpen: (key: string) => void }) {
  const [opened, setOpened] = useState<Opened[] | null>(null);
  const [opening, setOpening] = useState<number | null>(null);
  useEffect(() => {
    fetchOpened().then(setOpened, () => setOpened([]));
  }, []);
  const go = (key: string) => {
    onClose();
    onOpen(key);
  };
  const open = (h: SearchHit) => {
    if (opening) return;
    setOpening(h.conid);
    openInstrument(h)
      .then(
        (r) => go(r.key),
        (e) => toast(`Could not open ${h.symbol}: ${loadError(e)}`),
      )
      .finally(() => setOpening(null));
  };
  return (
    <HitSearch
      title="Search"
      label="Stock, ETF or index"
      onClose={onClose}
      hit={(h) => (
        <ListRow
          size="nav"
          key={h.conid}
          label={
            <>
              <span className="fn-inst-name">{h.symbol}</span> {h.name}
            </>
          }
          description={meta(h.exchange, h.secType)}
          trailing={opening === h.conid ? 'Opening…' : undefined}
          disabled={!!opening}
          onClick={() => open(h)}
          tabIndex={0}
        />
      )}
    >
      {opened && opened.length > 0 && (
        <div className="fn-opened">
          <SectionHeader label="Opened" count={opened.length} />
          {opened.map((o) => (
            <ListRow
              size="nav"
              key={o.key}
              label={
                <>
                  <span className="fn-inst-name">{o.key}</span> {o.name}
                </>
              }
              description={meta(o.exchange, o.secType)}
              onClick={() => go(o.key)}
              tabIndex={0}
            />
          ))}
        </div>
      )}
    </HitSearch>
  );
}

// The Watchlist view's Add symbol: a tapped match goes on the watchlist, which starts its backfill.
export function AddSymbolSheet({
  held,
  onClose,
  onAdded,
}: {
  held: string[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const [adding, setAdding] = useState<string | null>(null);
  const add = (h: SearchHit) => {
    if (adding) return;
    setAdding(h.symbol);
    addWatch(h)
      .then(
        (r) => {
          toast(
            r.added.length ? `Added ${h.symbol}, loading 2 years of prices` : `${h.symbol} is already on the watchlist`,
          );
          onAdded();
          onClose();
        },
        (e) => toast(`Could not add ${h.symbol}: ${loadError(e)}`),
      )
      .finally(() => setAdding(null));
  };
  return (
    <HitSearch
      title="Add symbol"
      label="Symbol or company"
      onClose={onClose}
      hit={(h) => {
        const on = held.includes(h.symbol);
        return (
          <ListRow
            size="nav"
            key={h.conid}
            label={
              <>
                <span className="fn-inst-name">{h.symbol}</span> {h.name}
              </>
            }
            description={meta(h.exchange, h.secType)}
            trailing={on ? 'On watchlist' : adding === h.symbol ? 'Adding…' : undefined}
            disabled={on || !!adding}
            onClick={() => add(h)}
            tabIndex={0}
          />
        );
      }}
    />
  );
}
