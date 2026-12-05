import { useEffect, useRef, useState } from 'react';
import { setUi, useStore } from '../app/store';
import { FINANCE_VIEWS, type FinanceView } from '../app/store/core';
import { Back } from '../app/touch/back';
import { showSnack } from '../codex/view';
import { ask } from '../codex/data/ask/ask';
import { loadErrorText } from '../../../shared/loadError';
import { Button, Chip, IconButton } from '../ui/Button';
import { Menu, MenuItem } from '../ui/Menu';
import { Icon } from '../ui/Icon';
import { EmptyState, SearchBox } from '../ui/Panel';
import { Row } from '../ui/Row';
import { Section } from '../ui/Section';
import { Skeleton } from '../ui/Skeleton';
import { cx } from '../ui/util';
import { HOLDING_SORTS, TXN_TYPES, dividendsAndFees, filterTxns, financeAsk, holdingRows, staleness, summary, syncErrorHint, type Account, type FinanceData, type HoldingSort, type Share, type TxnFilter } from '../../../shared/finance';
import { namedHoldings } from '../../../shared/market';
import { marketsAsk, watchMoverRows } from '../../../shared/world';
import { ShareBars } from './charts';
import { useFileDrop } from '../ui/useFileDrop';
import { STATEMENT_DROP, UploadSheet } from './FinanceSheets';
import { syncFinance } from './financeApi';
import { useFinance } from './useFinance';
import { useMarket } from './useMarket';
import { Markets } from './Markets';
import { useWorld } from './useWorld';
import type { WorldPage } from './worldApi';
import { Portfolio, ValueChart } from './Portfolio';
import { WatchlistScreen } from './Watchlist';
import { DetailScreen } from './Instrument';
import { SearchSheet } from './SearchSheet';
import { setPortfolioShown, usePortfolioShown } from './usePortfolioShown';
import { usePersonal } from './usePersonal';
import { Personal } from './Personal';
import '../styles/features/finance.css';
import { errText } from '../../../shared/util';

const nok = (n: number) => `${Math.round(n).toLocaleString('nb-NO')} NOK`;
const pct = (share: number) => `${Math.round(share * 100)}%`;

function More({ data, world, mine, syncing, onSearch, onUpload, onSynced }: { data: FinanceData; world: WorldPage | null; mine: boolean; syncing: boolean; onSearch: () => void; onUpload: () => void; onSynced: () => void }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const sync = () => {
    setOpen(false);
    syncFinance().then((r) => showSnack(r.message), (e) => showSnack(`Sync not started: ${loadErrorText(errText(e))}`)).finally(onSynced);
  };
  const eye = mine ? 'Hide portfolio' : 'Show portfolio';
  return (
    <span className="ov-more fn-more-menu">
      <IconButton size="sm" icon="search" label="Search" onClick={onSearch} />
      <IconButton size="sm" icon={mine ? 'eye-closed' : 'eye'} label={eye} onClick={() => setPortfolioShown(!mine)} />
      <IconButton ref={trigger} size="sm" icon="kebab-vertical" label="More" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <Menu trigger={trigger} onClose={() => setOpen(false)}>
          <MenuItem icon="sparkle" onClick={() => { setOpen(false); ask(mine || !world ? financeAsk(data, Date.now(), !mine) : marketsAsk(world), 'personal'); }}>Ask Claude</MenuItem>
          <MenuItem icon="sync" spin={syncing} disabled={syncing} onClick={sync}>{syncing ? 'Syncing…' : 'Sync now'}</MenuItem>
          <MenuItem icon="cloud-upload" onClick={() => { setOpen(false); onUpload(); }}>Upload statement</MenuItem>
          <MenuItem icon={mine ? 'eye-closed' : 'eye'} onClick={() => { setOpen(false); setPortfolioShown(!mine); }}>{eye}</MenuItem>
        </Menu>
      )}
    </span>
  );
}

function Header({ data }: { data: FinanceData }) {
  const s = summary(data);
  return (
    <div className="fn-head">
      <span className="fn-head-label">Total</span>
      <span className="fn-total fn-num">{nok(s.totalNok)}</span>
      {s.note && <span className="fn-note">{s.note}</span>}
      <ShareBars label="Accounts" rows={s.byAccount} format={nok} />
      <ShareBars label="Currencies" rows={s.byCurrency} format={nok} />
    </div>
  );
}

function AccountRow({ account: a, share, mine, now }: { account: Account; share?: Share; mine: boolean; now: number }) {
  const st = staleness(a, now);
  const hint = a.lastError && syncErrorHint(a.lastError.message);
  return (
    <div className="fn-account">
      <Row
        plain
        leading={<Icon name="graph-line" />}
        title={a.name === a.id ? a.id : `${a.name} · ${a.id}`}
        meta={<><span className={cx(st.stale && 'fn-stale')} title={a.updatedAt ? new Date(a.updatedAt).toLocaleString() : undefined}>{st.text}</span> · {a.source}</>}
        state={mine ? <span className="fn-num">{share ? nok(share.valueNok) : 'No holdings'}</span> : undefined}
      />
      {a.lastError && (
        <div className="fn-error" role="alert">
          <Icon name="error" />
          <span>Sync failed {new Date(a.lastError.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}: {a.lastError.message}{hint && <>. {hint}</>}</span>
        </div>
      )}
    </div>
  );
}

// Stands in for the personal sections while the portfolio is hidden on this device.
function PortfolioHidden() {
  return (
    <div className="ui-group">
      <Row plain leading={<Icon name="eye-closed" />} title="Portfolio hidden" state={<Button size="sm" onClick={() => setPortfolioShown(true)}>Show</Button>} />
    </div>
  );
}

function PersonalHidden() {
  return (
    <div className="ui-group">
      <Row plain leading={<Icon name="eye-closed" />} title="My finances hidden" state={<Button size="sm" onClick={() => setPortfolioShown(true)}>Show</Button>} />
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
      <Section label="Holdings" count={rows.length} action={<span className="fn-ranges">{HOLDING_SORTS.map((s) => <Chip key={s} size="sm" on={s === sort} aria-pressed={s === sort} onClick={() => setSort(s)}>{SORT_LABEL[s]}</Chip>)}</span>} />
      {rows.length ? (
        <div className="fn-table-wrap">
          <table className="fn-table">
            <thead>
              <tr>
                <th>Instrument</th>
                <th className="num">Quantity</th>
                <th className="num">Cost</th>
                <th className="num" aria-sort={sort === 'value' ? 'descending' : undefined}>Value</th>
                <th className="num" aria-sort={sort === 'gain' ? 'descending' : undefined}>Gain</th>
                <th className="num" aria-sort={sort === 'weight' ? 'descending' : undefined}>Weight</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.accountId}:${r.symbol || r.name}`}>
                  <td className="fn-inst">
                    {r.symbol
                      ? <button type="button" className="fn-open fn-inst-name" onClick={() => onOpen(r.symbol)}>{r.name || r.symbol}</button>
                      : <span className="fn-inst-name">{r.name}</span>}
                    <span className="fn-note">{[r.name && r.symbol, many && r.accountId].filter(Boolean).join(' · ')}</span>
                  </td>
                  <td className="num fn-num">{qty(r.quantity)}</td>
                  <td className="num fn-num">{r.costNok === null ? '-' : nok(r.costNok)}</td>
                  <td className="num fn-num">{r.valueNok === null ? `${qty(r.valueLocal)} ${r.currency}` : nok(r.valueNok)}</td>
                  <td className={cx('num fn-num', r.gainNok !== null && r.gainNok > 0 && 'fn-up', r.gainNok !== null && r.gainNok < 0 && 'fn-down')}>
                    {r.gainNok === null ? '-' : <>{r.gainNok > 0 ? '+' : ''}{nok(r.gainNok)}{r.gainPct !== null && <span className="fn-gain-pct"> {r.gainPct > 0 ? '+' : ''}{Math.round(r.gainPct)}%</span>}</>}
                  </td>
                  <td className="num fn-num">{r.weight === null ? '-' : pct(r.weight)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <div className="fn-note fn-empty">No holdings</div>}
    </div>
  );
}

const TXN_PAGE = 100;
const money = (n: number, currency: string) => `${n.toLocaleString('nb-NO', { maximumFractionDigits: 2 })} ${currency}`;
const signed = (n: number) => cx('num fn-num', n > 0 && 'fn-up', n < 0 && 'fn-down');

function Transactions({ data }: { data: FinanceData }) {
  const [f, setF] = useState<TxnFilter>({});
  const [limit, setLimit] = useState(TXN_PAGE);
  const set = (patch: TxnFilter) => { setF({ ...f, ...patch }); setLimit(TXN_PAGE); };
  const rows = filterTxns(data.txns, f);
  const many = data.accounts.length > 1;
  const filtered = !!(f.account || f.type || f.text?.trim() || f.from || f.to);
  return (
    <div>
      <Section label="Transactions" count={rows.length} action={filtered ? <Button size="sm" onClick={() => set({ account: '', type: '', text: '', from: '', to: '' })}>Clear</Button> : undefined} />
      <div className="fn-filters">
        <SearchBox label="Name or symbol" value={f.text ?? ''} onChange={(text) => set({ text })} />
        {many && (
          <select aria-label="Account" value={f.account ?? ''} onChange={(e) => set({ account: e.target.value })}>
            <option value="">All accounts</option>
            {data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name === a.id ? a.id : `${a.name} · ${a.id}`}</option>)}
          </select>
        )}
        <select aria-label="Type" value={f.type ?? ''} onChange={(e) => set({ type: e.target.value as TxnFilter['type'] })}>
          <option value="">All types</option>
          {TXN_TYPES.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
        </select>
        <span className="fn-dates">
          <input type="date" aria-label="From" value={f.from ?? ''} max={f.to || undefined} onChange={(e) => set({ from: e.target.value })} />
          <span>to</span>
          <input type="date" aria-label="To" value={f.to ?? ''} min={f.from || undefined} onChange={(e) => set({ to: e.target.value })} />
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
                    <span className="fn-note">{[t.name && t.symbol, many && t.accountId].filter(Boolean).join(' · ')}</span>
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
          {rows.length > limit && <div className="fn-more"><Button size="sm" onClick={() => setLimit(limit + TXN_PAGE)}>Show {Math.min(TXN_PAGE, rows.length - limit)} more of {rows.length - limit}</Button></div>}
        </div>
      ) : <div className="fn-note fn-empty">{data.txns.length ? 'No transactions match' : 'No transactions'}</div>}
    </div>
  );
}

function DividendsFees({ data }: { data: FinanceData }) {
  const df = dividendsAndFees(data);
  if (!df.years.length) return null;
  return (
    <div>
      <Section label="Dividends and fees" />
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

const VIEW_LABEL: Record<FinanceView, string> = { markets: 'Markets', portfolio: 'Portfolio', watchlist: 'Watchlist', personal: 'My finances' };

function ViewControl({ view, onView }: { view: FinanceView; onView: (v: FinanceView) => void }) {
  return (
    <div className="view-seg fn-views" role="radiogroup" aria-label="Finance view">
      {FINANCE_VIEWS.map((v) => <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? 'on' : ''} onClick={() => onView(v)}>{VIEW_LABEL[v]}</button>)}
    </div>
  );
}

export function Finance({ shown }: { shown: boolean }) {
  const { data: raw, error, reload } = useFinance(shown);
  const market = useMarket(shown);
  const mine = usePortfolioShown();
  const [upload, setUpload] = useState<File[] | null>(null);
  const [view, setView] = useState<FinanceView>('markets');
  const [symbol, setSymbol] = useState<string | null>(null);
  const [search, setSearch] = useState(false);
  const world = useWorld(shown && view === 'markets' && !symbol);
  const personal = usePersonal(shown && mine && view === 'personal');
  const link = useStore((s) => s.ui.finance);
  useEffect(() => {
    if (!link) return;
    setUi({ finance: null });
    setView(link.view);
    setSymbol(link.symbol);
  }, [link]);
  const drop = useFileDrop(setUpload, { ...STATEMENT_DROP, enabled: !!raw && !upload });
  const sheet = <>
    {upload && <UploadSheet files={upload.length ? upload : undefined} onClose={() => setUpload(null)} onUploaded={() => void reload()} />}
    {search && <SearchSheet onClose={() => setSearch(false)} onOpen={setSymbol} />}
  </>;
  if (error) return <EmptyState size="sm" icon="graph-line" title="Could not load finance" hint={error} action={<Button size="sm" onClick={() => void reload()}>Retry</Button>} />;
  if (!raw) return <Skeleton />;
  const data = market.data ? namedHoldings(raw, market.data.watchlist) : raw;
  const shares = new Map(summary(data).byAccount.map((s) => [s.key, s]));
  const now = Date.now();
  // A stock page sits over the view it was opened from; Back returns to that view.
  if (symbol) return (
    <>
      <div className="wk"><div className="wk-scroll"><div className="mt-page fn-page">
        <Back close={() => setSymbol(null)} />
        <DetailScreen key={symbol} symbol={symbol} data={data} mine={mine} market={market.data} onBack={() => setSymbol(null)} onUpload={() => setUpload([])} onWatched={() => void market.reload()} />
      </div></div></div>
      {sheet}
    </>
  );
  const more = <More data={data} world={world.data} mine={mine} syncing={data.syncing} onSearch={() => setSearch(true)} onUpload={() => setUpload([])} onSynced={() => { void reload(); void market.reload(); }} />;
  const portfolio = data.accounts.length ? (
    <>
      {mine && <Header data={data} />}
      <div>
        <Section label="Accounts" count={data.accounts.length} />
        <div className="ui-group">
          {data.accounts.map((a) => <AccountRow key={a.id} account={a} share={shares.get(a.id)} mine={mine} now={now} />)}
        </div>
      </div>
      {mine ? (
        <>
          <ValueChart data={data} now={now} />
          <Holdings data={data} onOpen={setSymbol} />
          <Portfolio data={data} market={market.data} now={now} onUpload={() => setUpload([])} />
          <Transactions data={data} />
          <DividendsFees data={data} />
        </>
      ) : <PortfolioHidden />}
    </>
  ) : <EmptyState icon="graph-line" area="finance" title="No finance data yet" hint="The daily IB sync fills this page, or upload an activity statement" action={<Button size="sm" icon="cloud-upload" onClick={() => setUpload([])}>Upload statement</Button>} />;
  return (
    <div className="wk"><div className="wk-scroll"><div className={cx('mt-page fn-page', drop.over && 'fn-drop')} {...drop.props}>
      {drop.over && <div className="fn-drop-hint" role="status"><Icon name="cloud-upload" />Drop an IB activity statement CSV to upload it</div>}
      <div className="fn-top">
        <span className="fn-head-top"><span className="fn-title">Finance</span>{more}</span>
        <ViewControl view={view} onView={setView} />
      </div>
      {view === 'markets' ? <Markets world={world.data} error={world.error} watchlist={market.data ? watchMoverRows(market.data) : []} onOpen={setSymbol} />
        : view === 'watchlist' ? <WatchlistScreen market={market.data} mine={mine} onChanged={() => void market.reload()} onOpen={setSymbol} />
        : view === 'personal' ? (mine ? <Personal page={personal.data} error={personal.error} reload={() => void personal.reload()} now={now} /> : <PersonalHidden />)
        : portfolio}
      {sheet}
    </div></div></div>
  );
}
