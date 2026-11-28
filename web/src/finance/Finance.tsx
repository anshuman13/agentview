import { useRef, useState, type ReactNode } from 'react';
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
import { HOLDING_SORTS, SERIES_RANGES, TXN_TYPES, dividendsAndFees, filterTxns, financeAsk, holdingRows, lineTone, staleness, summary, syncErrorHint, valueSeries, type Account, type FinanceData, type HoldingSort, type SeriesRange, type Share, type TxnFilter } from '../../../shared/finance';
import { useFileDrop } from '../ui/useFileDrop';
import { STATEMENT_DROP, UploadSheet } from './FinanceSheets';
import { syncFinance } from './financeApi';
import { useFinance } from './useFinance';
import '../styles/features/finance.css';

const nok = (n: number) => `${Math.round(n).toLocaleString('nb-NO')} NOK`;
const pct = (share: number) => `${Math.round(share * 100)}%`;
const chart = (i: number) => `var(--chart-${(i % 6) + 1})`;

function Shares({ label, rows }: { label: string; rows: Share[] }) {
  if (rows.length < 2) return null;
  return (
    <div className="fn-split">
      <span className="fn-split-label">{label}</span>
      <span className="fn-bar" aria-hidden="true">
        {rows.map((r, i) => <span key={r.key} style={{ flexGrow: r.share, background: chart(i) }} />)}
      </span>
      {rows.map((r, i) => (
        <span key={r.key} className="fn-share">
          <span className="fn-swatch" style={{ background: chart(i) }} />
          <span className="fn-share-name">{r.label}</span>
          <span className="fn-num">{nok(r.valueNok)}</span>
          <span className="fn-num fn-pct">{pct(r.share)}</span>
        </span>
      ))}
    </div>
  );
}

function More({ data, syncing, onUpload, onSynced }: { data: FinanceData; syncing: boolean; onUpload: () => void; onSynced: () => void }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const sync = () => {
    setOpen(false);
    syncFinance().then((r) => showSnack(r.message), (e) => showSnack(`Sync not started: ${loadErrorText(e instanceof Error ? e.message : String(e))}`)).finally(onSynced);
  };
  return (
    <span className="ov-more fn-more-menu">
      <IconButton ref={trigger} size="sm" icon="kebab-vertical" label="More" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <Menu trigger={trigger} onClose={() => setOpen(false)}>
          <MenuItem icon="sparkle" onClick={() => { setOpen(false); ask(financeAsk(data, Date.now()), 'personal'); }}>Ask Claude</MenuItem>
          <MenuItem icon="sync" spin={syncing} disabled={syncing} onClick={sync}>{syncing ? 'Syncing…' : 'Sync now'}</MenuItem>
          <MenuItem icon="cloud-upload" onClick={() => { setOpen(false); onUpload(); }}>Upload statement</MenuItem>
        </Menu>
      )}
    </span>
  );
}

function Header({ data, more }: { data: FinanceData; more: ReactNode }) {
  const s = summary(data);
  return (
    <div className="fn-head">
      <span className="fn-head-top"><span className="fn-head-label">Total</span>{more}</span>
      <span className="fn-total fn-num">{nok(s.totalNok)}</span>
      {s.note && <span className="fn-note">{s.note}</span>}
      <Shares label="Accounts" rows={s.byAccount} />
      <Shares label="Currencies" rows={s.byCurrency} />
    </div>
  );
}

function AccountRow({ account: a, share, now }: { account: Account; share?: Share; now: number }) {
  const st = staleness(a, now);
  const hint = a.lastError && syncErrorHint(a.lastError.message);
  return (
    <div className="fn-account">
      <Row
        plain
        leading={<Icon name="graph-line" />}
        title={a.name === a.id ? a.id : `${a.name} · ${a.id}`}
        meta={<><span className={cx(st.stale && 'fn-stale')} title={a.updatedAt ? new Date(a.updatedAt).toLocaleString() : undefined}>{st.text}</span> · {a.source}</>}
        state={<span className="fn-num">{share ? nok(share.valueNok) : 'No holdings'}</span>}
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

const localDay = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const shortDay = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

function ValueChart({ data, now }: { data: FinanceData; now: number }) {
  const [range, setRange] = useState<SeriesRange>('1Y');
  const pts = valueSeries(data.snapshots, range, localDay(now));
  const values = pts.map((p) => p.valueNok);
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${(pts.length > 1 ? (i / (pts.length - 1)) * 100 : 50).toFixed(2)},${(95 - ((p.valueNok - lo) / span) * 90).toFixed(2)}`).join('');
  const change = pts.length > 1 ? values[values.length - 1] - values[0] : 0;
  return (
    <div>
      <Section label="Value" action={<span className="fn-ranges">{SERIES_RANGES.map((r) => <Chip key={r} size="sm" on={r === range} aria-pressed={r === range} onClick={() => setRange(r)}>{r}</Chip>)}</span>} />
      {pts.length ? (
        <figure className="fn-chart">
          <figcaption>
            <span className={cx('fn-num', change > 0 && 'fn-up', change < 0 && 'fn-down')}>{change > 0 ? '+' : ''}{nok(change)}</span>
            <span className="fn-note">{shortDay(pts[0].day)} - {shortDay(pts[pts.length - 1].day)}</span>
          </figcaption>
          <div className="fn-plot">
            <svg className="fn-line" style={{ color: `var(--${lineTone(change)})` }} viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`Total value in NOK, ${range}`}>
              {[5, 50, 95].map((y) => <line key={y} className="grid" x1="0" x2="100" y1={y} y2={y} />)}
              <path d={pts.length > 1 ? d : `${d}l0.01,0`} />
            </svg>
            <span className="fn-axis fn-num"><span>{nok(hi)}</span><span>{nok(lo)}</span></span>
          </div>
        </figure>
      ) : <div className="fn-note fn-empty">No values in this range</div>}
    </div>
  );
}

const qty = (n: number) => n.toLocaleString('nb-NO', { maximumFractionDigits: 4 });
const SORT_LABEL: Record<HoldingSort, string> = { value: 'Value', gain: 'Gain', weight: 'Weight' };

function Holdings({ data }: { data: FinanceData }) {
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
                    <span className="fn-inst-name">{r.name || r.symbol}</span>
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

export function Finance({ shown }: { shown: boolean }) {
  const { data, error, reload } = useFinance(shown);
  const [upload, setUpload] = useState<File[] | null>(null);
  const drop = useFileDrop(setUpload, { ...STATEMENT_DROP, enabled: !!data && !upload });
  const sheet = upload && <UploadSheet files={upload.length ? upload : undefined} onClose={() => setUpload(null)} onUploaded={() => void reload()} />;
  if (error) return <EmptyState size="sm" icon="graph-line" title="Could not load finance" hint={error} action={<Button size="sm" onClick={() => void reload()}>Retry</Button>} />;
  if (!data) return <Skeleton />;
  const shares = new Map(summary(data).byAccount.map((s) => [s.key, s]));
  const now = Date.now();
  const more = <More data={data} syncing={data.syncing} onUpload={() => setUpload([])} onSynced={() => void reload()} />;
  return (
    <div className="wk"><div className="wk-scroll"><div className={cx('mt-page fn-page', drop.over && 'fn-drop')} {...drop.props}>
      {drop.over && <div className="fn-drop-hint" role="status"><Icon name="cloud-upload" />Drop an IB activity statement CSV to upload it</div>}
      {data.accounts.length ? (
        <>
          <Header data={data} more={more} />
          <div>
            <Section label="Accounts" count={data.accounts.length} />
            <div className="ui-group">
              {data.accounts.map((a) => <AccountRow key={a.id} account={a} share={shares.get(a.id)} now={now} />)}
            </div>
          </div>
          <ValueChart data={data} now={now} />
          <Holdings data={data} />
          <Transactions data={data} />
          <DividendsFees data={data} />
        </>
      ) : <><span className="fn-head-top fn-head-end">{more}</span><EmptyState icon="graph-line" area="finance" title="No finance data yet" hint="The daily IB sync fills this page, or upload an activity statement" action={<Button size="sm" icon="cloud-upload" onClick={() => setUpload([])}>Upload statement</Button>} /></>}
      {sheet}
    </div></div></div>
  );
}
