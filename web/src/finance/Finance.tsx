import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { setUi, useStore } from '../app/store';
import { FINANCE_VIEWS, type FinanceView } from '../app/store/core';

import { ask } from '../hub/ask/data/ask';
import { loadErrorText } from '../../../shared/chat/loadError';
import {
  Button,
  IconButton,
  EmptyState,
  ListRow,
  Menu,
  MenuItem,
  Pressable,
  SearchBox,
  SectionHeader,
  Select,
  Skeleton,
  TextField,
  toast,
  Tooltip,
  SegmentedControl,
  SettingsRow,
} from '../ui';
import { Icon } from '../ui/Icon';
import { cx, useSlot } from '../ui/util';
import {
  HOLDING_SORTS,
  TXN_TYPES,
  dividendsAndFees,
  filterTxns,
  financeAsk,
  holdingRows,
  staleness,
  summary,
  syncErrorHint,
  type Account,
  type FinanceData,
  type HoldingSort,
  type Share,
  type TxnFilter,
} from '../../../shared/finance/finance';
import { namedHoldings } from '../../../shared/finance/market';
import { marketsAsk, watchMoverRows } from '../../../shared/finance/world';
import { useFileDrop } from '../ui/hooks/useFileDrop';
import { STATEMENT_DROP, UploadSheet } from './FinanceSheets';
import { syncFinance } from './financeApi';
import { useFinance } from './useFinance';
import { useMarket } from './useMarket';
import { Markets, marketsAsOf, when } from './Markets';
import { useWorld } from './useWorld';
import type { WorldPage } from './worldApi';
import { Allocation, Overview, Returns } from './Portfolio';
import { WatchlistScreen } from './Watchlist';
import { DetailScreen, Top } from './Instrument';
import { SearchSheet } from './SearchSheet';
import { setPortfolioShown, usePortfolioShown } from './usePortfolioShown';
import { usePersonal } from './usePersonal';
import { Personal } from './Personal';
import '../styles/features/finance.css';
import { errText } from '../../../shared/util';

const nok = (n: number) => `${Math.round(n).toLocaleString('nb-NO')} NOK`;
const pct = (share: number) => `${Math.round(share * 100)}%`;

function More({
  data,
  world,
  mine,
  syncing,
  asOf,
  onSearch,
  onUpload,
  onSynced,
}: {
  data: FinanceData;
  world: WorldPage | null;
  mine: boolean;
  syncing: boolean;
  asOf: number | null;
  onSearch: () => void;
  onUpload: () => void;
  onSynced: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const sync = () => {
    setOpen(false);
    syncFinance()
      .then(
        (r) => toast(r.message),
        (e) => toast(`Sync not started: ${loadErrorText(errText(e))}`),
      )
      .finally(onSynced);
  };
  const eye = mine ? 'Hide portfolio' : 'Show portfolio';
  return (
    <span className="fn-acts">
      {asOf !== null && <span className="fn-note fn-asof-page">as of {when(asOf)}</span>}
      <IconButton icon="search" label="Search" onClick={onSearch} />
      <IconButton icon={mine ? 'eye-closed' : 'eye'} label={eye} onClick={() => setPortfolioShown(!mine)} />
      <IconButton
        ref={trigger}
        icon="kebab-horizontal"
        label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <Menu trigger={trigger} onClose={() => setOpen(false)}>
          <MenuItem
            icon="sparkle"
            onClick={() => {
              setOpen(false);
              ask(mine || !world ? financeAsk(data, Date.now(), !mine) : marketsAsk(world), 'personal');
            }}
          >
            Ask Claude
          </MenuItem>
          <MenuItem icon="sync" spin={syncing} disabled={syncing} onClick={sync}>
            {syncing ? 'Syncing…' : 'Sync now'}
          </MenuItem>
          <MenuItem
            icon="cloud-upload"
            onClick={() => {
              setOpen(false);
              onUpload();
            }}
          >
            Upload statement
          </MenuItem>
          <MenuItem
            icon={mine ? 'eye-closed' : 'eye'}
            onClick={() => {
              setOpen(false);
              setPortfolioShown(!mine);
            }}
          >
            {eye}
          </MenuItem>
        </Menu>
      )}
    </span>
  );
}

function AccountRow({ account: a, share, mine, now }: { account: Account; share?: Share; mine: boolean; now: number }) {
  const st = staleness(a, now);
  const hint = a.lastError && syncErrorHint(a.lastError.message);
  const failed =
    a.lastError &&
    `Sync failed ${new Date(a.lastError.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}: ${a.lastError.message}${hint ? `. ${hint}` : ''}`;
  return (
    <div className="fn-account">
      <ListRow
        size="nav"
        icon={<Icon name="graph-line" />}
        label={a.name === a.id ? a.id : `${a.name} · ${a.id}`}
        description={
          <>
            <Tooltip text={a.updatedAt ? new Date(a.updatedAt).toLocaleString() : undefined}>
              <span className={cx(st.stale && 'fn-stale')}>{st.text}</span>
            </Tooltip>{' '}
            · {a.source}
          </>
        }
        trailing={mine ? <span className="fn-num">{share ? nok(share.valueNok) : 'No holdings'}</span> : undefined}
      />
      {failed && (
        <div className="fn-error" role="alert">
          <Icon name="error" />
          <Tooltip text={failed} whenTruncated>
            <span className="fn-error-text">{failed}</span>
          </Tooltip>
        </div>
      )}
    </div>
  );
}

// Stands in for the personal sections while the portfolio is hidden on this device.
function PortfolioHidden() {
  return (
    <div className="ui-group">
      <ListRow
        size="nav"
        icon={<Icon name="eye-closed" />}
        label="Portfolio hidden"
        trailing={
          <Button small onClick={() => setPortfolioShown(true)}>
            Show
          </Button>
        }
      />
    </div>
  );
}

function PersonalHidden() {
  return (
    <div className="ui-group">
      <ListRow
        size="nav"
        icon={<Icon name="eye-closed" />}
        label="My finances hidden"
        trailing={
          <Button small onClick={() => setPortfolioShown(true)}>
            Show
          </Button>
        }
      />
    </div>
  );
}

const qty = (n: number) => n.toLocaleString('nb-NO', { maximumFractionDigits: 4 });
const SORT_LABEL: Record<HoldingSort, string> = { value: 'Value', gain: 'Gain', weight: 'Weight' };

function Holdings({ data, onOpen }: { data: FinanceData; onOpen: (symbol: string) => void }) {
  const [sort, setSort] = useState<HoldingSort>('value');
  const rows = holdingRows(data, sort);
  const many = data.accounts.length > 1;
  return (
    <div>
      <SectionHeader
        label="Holdings"
        count={rows.length}
        meta={
          <span className="fn-ranges">
            <SegmentedControl
              label="Sort holdings"
              options={HOLDING_SORTS.map((v) => ({ value: v, label: SORT_LABEL[v] }))}
              value={sort}
              onChange={setSort}
            />
          </span>
        }
      />
      {rows.length ? (
        <div className="fn-table-wrap fn-holdings">
          <table className="fn-table">
            <thead>
              <tr>
                <th>Instrument</th>
                <th className="num fn-opt">Quantity</th>
                <th className="num fn-opt">Cost</th>
                <th className="num" aria-sort={sort === 'value' ? 'descending' : undefined}>
                  Value
                </th>
                <th className="num" aria-sort={sort === 'gain' ? 'descending' : undefined}>
                  Gain
                </th>
                <th className="num" aria-sort={sort === 'weight' ? 'descending' : undefined}>
                  Weight
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.accountId}:${r.symbol || r.name}`}>
                  <td className="fn-inst">
                    {r.symbol ? (
                      <Pressable type="button" className="fn-open fn-inst-name" onClick={() => onOpen(r.symbol)}>
                        {r.name || r.symbol}
                      </Pressable>
                    ) : (
                      <span className="fn-inst-name">{r.name}</span>
                    )}
                    <span className="fn-note">
                      {[r.name && r.symbol, many && r.accountId].filter(Boolean).join(' · ')}
                    </span>
                  </td>
                  <td className="num fn-num fn-opt">{qty(r.quantity)}</td>
                  <td className="num fn-num fn-opt">{r.costNok === null ? '-' : nok(r.costNok)}</td>
                  <td className="num fn-num">
                    {r.valueNok === null ? `${qty(r.valueLocal)} ${r.currency}` : nok(r.valueNok)}
                  </td>
                  <td
                    className={cx(
                      'num fn-num',
                      r.gainNok !== null && r.gainNok > 0 && 'fn-up',
                      r.gainNok !== null && r.gainNok < 0 && 'fn-down',
                    )}
                  >
                    {r.gainNok === null ? (
                      '-'
                    ) : (
                      <>
                        {r.gainNok > 0 ? '+' : ''}
                        {nok(r.gainNok)}
                        {r.gainPct !== null && (
                          <span className="fn-gain-pct">
                            {' '}
                            {r.gainPct > 0 ? '+' : ''}
                            {Math.round(r.gainPct)}%
                          </span>
                        )}
                      </>
                    )}
                  </td>
                  <td className="num fn-num">{r.weight === null ? '-' : pct(r.weight)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState look="line" title="No holdings" />
      )}
    </div>
  );
}

const TXN_PAGE = 100;
const money = (n: number, currency: string) => `${n.toLocaleString('nb-NO', { maximumFractionDigits: 2 })} ${currency}`;
const signed = (n: number) => cx('num fn-num', n > 0 && 'fn-up', n < 0 && 'fn-down');

function Transactions({ data }: { data: FinanceData }) {
  const [f, setF] = useState<TxnFilter>({});
  const [limit, setLimit] = useState(TXN_PAGE);
  const set = (patch: TxnFilter) => {
    setF({ ...f, ...patch });
    setLimit(TXN_PAGE);
  };
  const rows = filterTxns(data.txns, f);
  const many = data.accounts.length > 1;
  const filtered = !!(f.account || f.type || f.text?.trim() || f.from || f.to);
  return (
    <div>
      <SectionHeader
        label="Transactions"
        count={rows.length}
        meta={
          filtered ? (
            <Button small onClick={() => set({ account: '', type: '', text: '', from: '', to: '' })}>
              Clear
            </Button>
          ) : undefined
        }
      />
      <div className="fn-filters">
        <SearchBox label="Name or symbol" value={f.text ?? ''} onChange={(text) => set({ text })} />
        {many && (
          <Select bare aria-label="Account" value={f.account ?? ''} onChange={(e) => set({ account: e.target.value })}>
            <option value="">All accounts</option>
            {data.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name === a.id ? a.id : `${a.name} · ${a.id}`}
              </option>
            ))}
          </Select>
        )}
        <Select
          bare
          aria-label="Type"
          value={f.type ?? ''}
          onChange={(e) => set({ type: e.target.value as TxnFilter['type'] })}
        >
          <option value="">All types</option>
          {TXN_TYPES.map((t) => (
            <option key={t} value={t}>
              {t[0].toUpperCase() + t.slice(1)}
            </option>
          ))}
        </Select>
        <span className="fn-dates">
          <TextField
            bare
            type="date"
            aria-label="From"
            value={f.from ?? ''}
            max={f.to || undefined}
            onChange={(e) => set({ from: e.target.value })}
          />
          <span>to</span>
          <TextField
            bare
            type="date"
            aria-label="To"
            value={f.to ?? ''}
            min={f.from || undefined}
            onChange={(e) => set({ to: e.target.value })}
          />
        </span>
      </div>
      {rows.length ? (
        <div className="fn-table-wrap">
          <table className="fn-table">
            <thead>
              <tr>
                <th aria-sort="descending">Date</th>
                <th>Type</th>
                <th>Instrument</th>
                <th className="num">Quantity</th>
                <th className="num">Amount</th>
                <th className="num">NOK</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((t) => (
                <tr key={t.key}>
                  <td className="fn-num">{t.date}</td>
                  <td className="fn-type">{t.type}</td>
                  <td className="fn-inst">
                    <span className="fn-inst-name">{t.name || t.symbol || '-'}</span>
                    <span className="fn-note">
                      {[t.name && t.symbol, many && t.accountId].filter(Boolean).join(' · ')}
                    </span>
                  </td>
                  <td className="num fn-num">{t.quantity ? qty(t.quantity) : ''}</td>
                  <td className="num fn-num">
                    {money(t.amount, t.currency)}
                    {t.fee > 0 && <span className="fn-note fn-fee">fee {money(t.fee, t.currency)}</span>}
                  </td>
                  <td className={signed(t.amountNok ?? 0)}>{t.amountNok === null ? '-' : nok(t.amountNok)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > limit && (
            <div className="fn-more">
              <Button small onClick={() => setLimit(limit + TXN_PAGE)}>
                Show {Math.min(TXN_PAGE, rows.length - limit)} more of {rows.length - limit}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <EmptyState look="line" title={data.txns.length ? 'No transactions match' : 'No transactions'} />
      )}
    </div>
  );
}

function DividendsFees({ data }: { data: FinanceData }) {
  const df = dividendsAndFees(data);
  if (!df.years.length) return null;
  return (
    <div>
      <SectionHeader label="Dividends and fees" />
      {df.note && <div className="fn-note">{df.note}</div>}
      <div className="fn-table-wrap">
        <table className="fn-table">
          <thead>
            <tr>
              <th>Year</th>
              <th className="num">Dividends</th>
              <th className="num">Tax</th>
              <th className="num">Fees</th>
              <th className="num">Interest</th>
            </tr>
          </thead>
          <tbody>
            {df.years.map((y) => (
              <tr key={y.year}>
                <td className="fn-num">{y.year}</td>
                <td className="num fn-num">{nok(y.dividendsNok)}</td>
                <td className="num fn-num">{nok(y.taxNok)}</td>
                <td className="num fn-num">{nok(y.feesNok)}</td>
                <td className="num fn-num">{nok(y.interestNok)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {df.byInstrument.length > 0 && (
        <div className="fn-table-wrap fn-sub">
          <table className="fn-table">
            <thead>
              <tr>
                <th>Dividends per instrument</th>
                <th className="num">Payments</th>
                <th className="num">Last</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {df.byInstrument.map((d) => (
                <tr key={d.symbol || d.name}>
                  <td className="fn-inst">
                    <span className="fn-inst-name">{d.name || d.symbol}</span>
                    {d.name && d.symbol && <span className="fn-note">{d.symbol}</span>}
                  </td>
                  <td className="num fn-num">{d.count}</td>
                  <td className="num fn-num">{d.lastDate}</td>
                  <td className="num fn-num">{nok(d.dividendsNok)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const VIEW_LABEL: Record<FinanceView, string> = {
  markets: 'Markets',
  portfolio: 'Portfolio',
  watchlist: 'Watchlist',
  personal: 'My finances',
};

const VIEW_OPTIONS = FINANCE_VIEWS.map((v) => ({ value: v, label: VIEW_LABEL[v] }));

const PAGES = {
  accounts: 'Accounts',
  holdings: 'Holdings',
  transactions: 'Transactions',
  dividends: 'Dividends and fees',
} as const;
type PortfolioPage = keyof typeof PAGES;

const accountsHint = (data: FinanceData) => {
  const n = data.accounts.length;
  const failed = data.accounts.filter((a) => a.lastError).length;
  return [n === 1 ? '1 account' : `${n} accounts`, failed > 0 && `${failed} sync failed`].filter(Boolean).join(' · ');
};

export function Finance({ shown }: { shown: boolean }) {
  const { data: raw, error, reload } = useFinance(shown);
  const market = useMarket(shown);
  const mine = usePortfolioShown();
  const [upload, setUpload] = useState<File[] | null>(null);
  const [view, setView] = useState<FinanceView>('markets');
  const [symbol, setSymbol] = useState<string | null>(null);
  const [page, setPage] = useState<PortfolioPage | null>(null);
  const [search, setSearch] = useState(false);
  const world = useWorld(shown && view === 'markets' && !symbol);
  const personal = usePersonal(shown && mine && view === 'personal');
  const link = useStore((s) => s.ui.finance);
  const slot = useSlot('page-finance-extra');
  useEffect(() => {
    if (!link) return;
    setUi({ finance: null });
    setView(link.view);
    setPage(null);
    setSymbol(link.symbol);
  }, [link]);
  const drop = useFileDrop(setUpload, { ...STATEMENT_DROP, enabled: !!raw && !upload });
  const sheet = (
    <>
      {upload && (
        <UploadSheet
          files={upload.length ? upload : undefined}
          onClose={() => setUpload(null)}
          onUploaded={() => void reload()}
        />
      )}
      {search && <SearchSheet onClose={() => setSearch(false)} onOpen={setSymbol} />}
    </>
  );
  if (error)
    return (
      <EmptyState
        look="line"
        size="sm"
        icon="graph-line"
        title="Could not load finance"
        hint={error}
        action={
          <Button small onClick={() => void reload()}>
            Retry
          </Button>
        }
      />
    );
  if (!raw) return <Skeleton />;
  const data = market.data ? namedHoldings(raw, market.data.watchlist) : raw;
  const shares = new Map(summary(data).byAccount.map((s) => [s.key, s]));
  const open = page && (mine || page === 'accounts') ? page : null;
  const years = dividendsAndFees(data).years.length;
  const now = Date.now();
  // A stock page sits over the view it was opened from; Back returns to that view.
  if (symbol)
    return (
      <>
        <div className="wk">
          <div className="wk-scroll">
            <div className="mt-page fn-page">
              <DetailScreen
                key={symbol}
                symbol={symbol}
                data={data}
                mine={mine}
                market={market.data}
                onBack={() => setSymbol(null)}
                onUpload={() => setUpload([])}
                onWatched={() => void market.reload()}
              />
            </div>
          </div>
        </div>
        {sheet}
      </>
    );
  const more = (
    <More
      data={data}
      world={world.data}
      mine={mine}
      syncing={data.syncing}
      asOf={view === 'markets' && !symbol && world.data ? marketsAsOf(world.data) : null}
      onSearch={() => setSearch(true)}
      onUpload={() => setUpload([])}
      onSynced={() => {
        void reload();
        void market.reload();
      }}
    />
  );
  const portfolio = data.accounts.length ? (
    open ? (
      <>
        <Top title={PAGES[open]} onBack={() => setPage(null)} />
        {open === 'accounts' ? (
          <div className="ui-group">
            {data.accounts.map((a) => (
              <AccountRow key={a.id} account={a} share={shares.get(a.id)} mine={mine} now={now} />
            ))}
          </div>
        ) : open === 'holdings' ? (
          <>
            <Allocation data={data} market={market.data} />
            <Holdings data={data} onOpen={setSymbol} />
            <Returns data={data} now={now} onUpload={() => setUpload([])} />
          </>
        ) : open === 'transactions' ? (
          <Transactions data={data} />
        ) : (
          <DividendsFees data={data} />
        )}
      </>
    ) : (
      <>
        {mine ? <Overview data={data} now={now} /> : <PortfolioHidden />}
        <div className="ui-group">
          <SettingsRow label="Accounts" hint={accountsHint(data)} onClick={() => setPage('accounts')} />
          {mine && (
            <>
              <SettingsRow
                label="Holdings"
                hint={`${holdingRows(data).length} holdings`}
                onClick={() => setPage('holdings')}
              />
              <SettingsRow
                label="Transactions"
                hint={`${data.txns.length} transactions`}
                onClick={() => setPage('transactions')}
              />
              {years > 0 && (
                <SettingsRow
                  label="Dividends and fees"
                  hint={years === 1 ? '1 year' : `${years} years`}
                  onClick={() => setPage('dividends')}
                />
              )}
            </>
          )}
        </div>
      </>
    )
  ) : (
    <EmptyState
      look="line"
      icon="graph-line"
      area="finance"
      title="No finance data yet"
      hint="The daily IB sync fills this page, or upload an activity statement"
      action={
        <Button small icon="cloud-upload" onClick={() => setUpload([])}>
          Upload statement
        </Button>
      }
    />
  );
  return (
    <div className="wk">
      <div className="wk-scroll">
        <div className={cx('mt-page fn-page', drop.over && 'fn-drop')} {...drop.props}>
          {drop.over && (
            <div className="fn-drop-hint" role="status">
              <Icon name="cloud-upload" />
              Drop an IB activity statement CSV to upload it
            </div>
          )}
          {slot && createPortal(more, slot)}
          <SegmentedControl
            label="Finance view"
            className="fn-views"
            options={VIEW_OPTIONS}
            value={view}
            onChange={(v) => {
              setView(v);
              setPage(null);
            }}
          />
          {view === 'markets' ? (
            <Markets
              world={world.data}
              error={world.error}
              watchlist={market.data ? watchMoverRows(market.data) : []}
              onOpen={setSymbol}
            />
          ) : view === 'watchlist' ? (
            <WatchlistScreen
              market={market.data}
              mine={mine}
              onChanged={() => void market.reload()}
              onOpen={setSymbol}
            />
          ) : view === 'personal' ? (
            mine ? (
              <Personal page={personal.data} error={personal.error} reload={() => void personal.reload()} now={now} />
            ) : (
              <PersonalHidden />
            )
          ) : (
            portfolio
          )}
          {sheet}
        </div>
      </div>
    </div>
  );
}
