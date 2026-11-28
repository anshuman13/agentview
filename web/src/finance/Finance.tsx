import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { EmptyState } from '../ui/Panel';
import { Row } from '../ui/Row';
import { Section } from '../ui/Section';
import { Skeleton } from '../ui/Skeleton';
import { cx } from '../ui/util';
import { staleness, summary, syncErrorHint, type Account, type FinanceData, type Share } from '../../../shared/finance';
import { useFinance } from './useFinance';
import '../styles/features/finance.css';

const nok = (n: number) => `${Math.round(n).toLocaleString('nb-NO')} NOK`;
const pct = (share: number) => `${Math.round(share * 100)}%`;

function Shares({ label, rows }: { label: string; rows: Share[] }) {
  if (rows.length < 2) return null;
  return (
    <div className="fn-split">
      <span className="fn-split-label">{label}</span>
      {rows.map((r) => (
        <span key={r.key} className="fn-share">
          <span className="fn-share-name">{r.label}</span>
          <span className="fn-num">{nok(r.valueNok)}</span>
          <span className="fn-num fn-pct">{pct(r.share)}</span>
        </span>
      ))}
    </div>
  );
}

function Header({ data }: { data: FinanceData }) {
  const s = summary(data);
  return (
    <div className="fn-head">
      <span className="fn-head-label">Total</span>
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

export function Finance({ shown }: { shown: boolean }) {
  const { data, error, reload } = useFinance(shown);
  if (error) return <EmptyState size="sm" icon="graph-line" title="Could not load finance" hint={error} action={<Button size="sm" onClick={() => void reload()}>Retry</Button>} />;
  if (!data) return <Skeleton />;
  if (!data.accounts.length) return <EmptyState icon="graph-line" title="No finance data yet" />;
  const shares = new Map(summary(data).byAccount.map((s) => [s.key, s]));
  const now = Date.now();
  return (
    <div className="wk"><div className="wk-scroll"><div className="mt-page fn-page">
      <Header data={data} />
      <div>
        <Section label="Accounts" count={data.accounts.length} />
        <div className="ui-group">
          {data.accounts.map((a) => <AccountRow key={a.id} account={a} share={shares.get(a.id)} now={now} />)}
        </div>
      </div>
    </div></div></div>
  );
}
