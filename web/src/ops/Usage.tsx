import type { UsageAccount } from '../../../shared/protocol';
import { useState } from 'react';
import {
  BarChart,
  EmptyState,
  IconButton,
  KeyValueList,
  LineChart,
  LoadingBar,
  Meter,
  SectionHeader,
  SegmentedControl,
  SettingsRow,
} from '../ui';
import { save, stored } from '../ui/util';
import { useLoad } from '../ui/hooks/useLoad';
import { dayBars, dayPeaks, limitRows, TOKEN_KINDS, TOKEN_LABEL, tokens, tokenTotals } from './usageLogic';
import { fetchUsage } from './usageApi';
import '../styles/features/usage.css';

function Limits({ a, now }: { a: UsageAccount; now: number }) {
  const rows = limitRows(a.latest, now);
  if (!rows.length) return <EmptyState look="line" title="No limits sampled yet" />;
  return (
    <div className="usage-limits">
      {rows.map((r) => (
        <Meter key={r.label} label={r.label} value={r.pct} meta={r.text || undefined} />
      ))}
    </div>
  );
}

function Week({ a, now }: { a: UsageAccount; now: number }) {
  const { fiveHour, week } = dayPeaks(a.series, now);
  if (!fiveHour.length && !week.length) return null;
  return (
    <section>
      <SectionHeader label="Last 7 days" />
      <LineChart
        label="Highest 5-hour and weekly use per day over the last 7 days"
        format={(n) => `${Math.round(n)}%`}
        baseline={0}
        series={[
          { key: 'five', label: '5-hour', color: 'var(--chart-1)', points: fiveHour },
          { key: 'week', label: 'Weekly', color: 'var(--chart-6)', points: week },
        ]}
      />
    </section>
  );
}

const shortDay = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function TokensPage({ a, onBack }: { a: UsageAccount; onBack: () => void }) {
  const totals = tokenTotals(a.days);
  return (
    <section className="usage-tokens">
      <span className="usage-back">
        <IconButton icon="arrow-left" label="Back" onClick={onBack} />
        Tokens per day, last {a.days.length} days
      </span>
      <KeyValueList items={TOKEN_KINDS.map((k) => ({ label: TOKEN_LABEL[k], value: tokens(totals[k]) }))} />
      <BarChart
        label="Tokens per day"
        plain
        format={tokens}
        rows={[...dayBars(a.days)].reverse().map((b) => ({ key: b.day, label: shortDay(b.day), value: b.total }))}
      />
    </section>
  );
}

const ACCOUNT_KEY = 'agentview.usage.account';

// One account at a time: a segmented control picks it (remembered, the first by default); with one account there is
// no control and its name heads the page.
export function Usage() {
  const [load] = useLoad(() => fetchUsage(30), 'usage');
  const [pick, setPick] = useState(() => stored(ACCOUNT_KEY, ''));
  const [tokensOpen, setTokensOpen] = useState(false);
  if (load.busy) return <LoadingBar label="Loading usage" />;
  if (load.error)
    return (
      <div className="usage">
        <EmptyState look="line" title={`Usage could not be loaded: ${load.error}`} />
      </div>
    );
  const accounts = load.data?.accounts ?? [];
  if (!accounts.length)
    return (
      <div className="usage">
        <EmptyState look="line" title="No Claude accounts or Codex are signed in" />
      </div>
    );
  const now = Date.now();
  const a = accounts.find((x) => x.account === pick) ?? accounts[0];
  const choose = (v: string) => {
    setPick(v);
    save(ACCOUNT_KEY, v);
  };
  return (
    <div className="usage">
      {accounts.length > 1 && (
        <SegmentedControl
          label="Account"
          className="usage-pick"
          options={accounts.map((x) => ({ value: x.account, label: x.name }))}
          value={a.account}
          onChange={choose}
        />
      )}
      <section key={a.account} className="usage-account" aria-label={a.name}>
        {accounts.length === 1 && <SectionHeader label={a.name} />}
        {tokensOpen ? (
          <TokensPage a={a} onBack={() => setTokensOpen(false)} />
        ) : (
          <div className="usage-body">
            <Limits a={a} now={now} />
            <Week a={a} now={now} />
            <div className="ui-group">
              <SettingsRow label="Tokens per day" onClick={() => setTokensOpen(true)} />
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
