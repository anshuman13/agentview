import { useEffect, useState } from 'react';
import { send, useStore } from '../../store';
import type { UsageReport } from '../../../../../shared/protocol';
import { billing, providerIcon } from '../../../../../shared/workspace/providers';
import { fetchUsage } from '../../../ops/usageApi';
import { stripText } from '../../../ops/usageLogic';
import { Icon } from '../../../ui/Icon';
import { command, spendLines, weekPace } from '../../../ui/util';
import { useCounts } from './counts';
import { Banner, Button, Meter, Pressable, Tooltip } from '../../../ui';
import { restartText } from './restartBanner';
import { useAppUpdate } from './appUpdate';
import { dismissQuickEntry, useQuickEntry } from '../../runtime/quickEntry';

export function Restarting() {
  const restarting = useStore((s) => s.ui.restarting && s.ui.connected);
  const busy = useStore((s) => s.live.filter((c) => c.running || c.agents).length);
  const agents = useStore((s) => s.live.reduce((n, c) => n + (c.agents ?? 0), 0));
  const waits = useStore((s) => s.ui.restartWaits);
  if (!restarting) return null;
  return (
    <Banner
      icon="debug-restart"
      action={
        <Button
          variant="ghost"
          small
          onClick={() => {
            if (
              busy &&
              !confirm(
                `Restart now? This stops ${agents ? `${agents} background agent${agents > 1 ? 's' : ''} and ` : ''}any running turn.`,
              )
            )
              return;
            send({ type: 'restart', now: true });
          }}
        >
          Restart now
        </Button>
      }
    >
      {restartText(waits, busy)}
    </Banner>
  );
}

// Shown once when the desktop app could not register ⇧⌘Space (DESK-11); a click dismisses it.
export function QuickEntryItem() {
  const { taken, dismissed } = useQuickEntry();
  if (!taken || dismissed) return null;
  return (
    <Tooltip text="Another app holds ⇧⌘Space, so it cannot show this window. Click to dismiss">
      <Pressable className="item warn" onClick={dismissQuickEntry}>
        <Icon name="warning" small /> Quick entry key is taken by another app
      </Pressable>
    </Tooltip>
  );
}

export function RunsItem() {
  const { running, waiting } = useCounts();
  if (!running && !waiting) return null;
  return (
    <Tooltip text="Loops and goals">
      <Pressable className="item" onClick={() => command('view:chats')}>
        <Icon name="sync" small /> {running} running{waiting > 0 && <span className="warn"> · {waiting} need you</span>}
      </Pressable>
    </Tooltip>
  );
}

const STRIP_MS = 5 * 60_000;

// The usage strip in the status bar: for each account its provider icon, a thin Meter (the closer of the two limits,
// warning from 95%) and "42% 2h 48m · 59% 4d 6h"; a click opens Usage. The tooltip adds the even week pace and spend.
export function UsageStrip() {
  const [report, setReport] = useState<UsageReport | null>(null);
  const live = useStore((s) => s.live);
  const models = useStore((s) => s.session.models);
  const active = useStore((s) => (s.session.provider === 'codex' ? 'codex' : s.session.account));
  const provider = useStore((s) => s.session.provider);
  useEffect(() => {
    let on = true;
    // A failed read keeps the last strip.
    const load = () =>
      void fetchUsage(1).then(
        (r) => on && setReport(r),
        () => null,
      );
    load();
    const t = setInterval(() => !document.hidden && load(), STRIP_MS);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, []);
  const now = Date.now();
  // Only the account the open chat runs on; an OpenRouter chat has no plan limits to show.
  const accounts = (report?.accounts ?? []).filter(
    (a) => a.account === active && provider !== 'openrouter' && (a.latest?.fiveHour || a.latest?.week),
  );
  if (!accounts.length) return null;
  const week = accounts[0].latest?.week?.resetsAt;
  const tip = [
    ...accounts.map((a) => `${a.name}: ${stripText(a.latest, now)}`),
    week ? `Even pace (100/7 a day): ${weekPace(week, now)}% by now` : '',
    ...spendLines(
      live.map((c) => c.spend),
      models,
      live.some((c) => billing(c.provider) !== 'usd'),
    ),
    'Click to open Usage',
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <Tooltip text={tip}>
      <Pressable className="item usage-strip" aria-label="Usage" onClick={() => command('page:usage')}>
        {accounts.map((a) => (
          <span key={a.account} className="us-account">
            <Icon name={providerIcon(a.account === 'codex' ? 'codex' : 'claude')} small />
            <Meter
              className="mt-strip"
              label={`${a.name} usage`}
              value={Math.max(a.latest?.fiveHour?.pct ?? 0, a.latest?.week?.pct ?? 0)}
              near={0.95}
            />
            {stripText(a.latest, now)}
          </span>
        ))}
      </Pressable>
    </Tooltip>
  );
}

export function CacheItem() {
  const cache = useStore((s) => s.session.cache);
  const [now, setNow] = useState(Date.now());
  const live = cache != null && cache.at + cache.ttlMs > now;
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => !document.hidden && setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  if (!cache) return null;
  const expires = cache.at + cache.ttlMs;
  const left = Math.max(0, Math.round((expires - now) / 1000));
  const k = (n: number) => `${Math.round(n / 1000)}k`;
  const title = `Prompt cache (${cache.ttlMs >= 3_600_000 ? '1h' : '5m'} TTL) ${left ? 'expires' : 'expired'} at ${new Date(expires).toLocaleTimeString()}. Last request read ${k(cache.readTokens)} cached tokens, wrote ${k(cache.writeTokens)}.`;
  return (
    <Tooltip text={title}>
      <span className={`item ${left ? '' : 'muted'}`}>
        <Icon name="database" small />{' '}
        {left ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Expired'}
      </span>
    </Tooltip>
  );
}

export function AppUpdateItem() {
  const { item, build } = useAppUpdate();
  if (!item) return null;
  const label = (
    <>
      <Icon name={item.icon} small spin={item.icon === 'loading'} /> {item.text}
    </>
  );
  if (!item.click) return <span className="item">{label}</span>;
  return (
    <Tooltip text="Rebuild the desktop app on this Mac at low priority">
      <Pressable className="item" onClick={build}>
        {label}
      </Pressable>
    </Tooltip>
  );
}
