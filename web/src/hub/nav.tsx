import { Fragment, useEffect, useMemo, useState } from 'react';
import { useAssistantStore, useAssistantData, useCodex, useSyncStatus } from './data';
import { reviewCount } from './wiki/data/wiki';
import { atTime } from './tasks/data/engine';
import { Icon } from '../ui/Icon';
import { ListRow, Pressable, RowList, SectionHeader, SegmentedControl, Tooltip } from '../ui';
import { areaVar } from '../../../shared/workspace/area';
import { ago } from '../ui/util';
import { FILTER_LABEL, openSearch, setView, useView, type Filter, type List } from './view';
import { type sharedSplit, useMinute, useSplit } from './tasks/split';
import { rowCounts } from '../app/shell/statusbar/counts';
import { useNeedsYou } from './NeedsYou';
import { queued, replyQueue } from './overview/ReplyQueue';
import { clock } from './tasks/week/time';
import type { Paused } from './data/sync';
import type { ScanHealth } from '../../../shared/hub/types';
import type { ScanNowName } from './data/store';

export const LISTS: { id: List; icon: string; label: string; hidden?: boolean }[] = [
  { id: 'search', icon: 'search', label: 'Search' },
  { id: 'today', icon: 'home', label: 'Overview' },
  { id: 'tasks', icon: 'checklist', label: 'Tasks' },
  { id: 'meetings', icon: 'record', label: 'Meetings' },
  { id: 'wiki', icon: 'book', label: 'Wiki' },
  { id: 'jobs', icon: 'history', label: 'Jobs' },
  { id: 'summary', icon: 'comment-discussion', label: 'Slack summary', hidden: true },
  { id: 'goals', icon: 'target', label: 'Goals' },
  { id: 'board', icon: 'project', label: 'Board' },
];
const taskCount = (s: ReturnType<typeof sharedSplit>, endOfDay: number) =>
  s.overdue.length +
  s.today.length +
  s.later.filter((r) => atTime(r.at)! < endOfDay).length +
  s.review.filter((r) => !queued(r)).length;
const FILTERS: Filter[] = ['all', 'work', 'personal'];

const SCAN_NAME: Record<string, string> = {
  'jobs:work': 'Jobs',
  'jobs:personal': 'Jobs',
  slack: 'Slack',
  gmail: 'Gmail',
  donecheck: 'Done check',
  'donecheck:work': 'Done check (work)',
  'donecheck:personal': 'Done check (personal)',
  calendar: 'Calendar',
  'calendar:work': 'Calendar (work)',
  'calendar:personal': 'Calendar (personal)',
};

export function pausedText(paused: Paused[], now = Date.now()) {
  const on = paused.filter((p) => p.until > now);
  if (!on.length) return '';
  const names = [...new Set(on.map((p) => SCAN_NAME[p.scan] ?? p.scan))];
  const scans = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return `${scans[0].toUpperCase()}${scans.slice(1)} scans paused: ${on[0].reason} until ${clock(Math.max(...on.map((p) => p.until)))}`;
}

const when = (t: number) =>
  t >= new Date().setHours(0, 0, 0, 0)
    ? clock(t)
    : new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });

const SCAN_NOW: Record<string, { idle: string; busy: string }> = {
  slack: { idle: 'Scan now', busy: 'Scanning' },
  gmail: { idle: 'Scan now', busy: 'Scanning' },
  'donecheck:work': { idle: 'Check now', busy: 'Checking' },
  'donecheck:personal': { idle: 'Check now', busy: 'Checking' },
};

export const scanNowLabel = (h: ScanHealth, busy: boolean) =>
  h.missing || !SCAN_NOW[h.scan] ? null : SCAN_NOW[h.scan][busy ? 'busy' : 'idle'];

export function scanText(h: ScanHealth) {
  const name = SCAN_NAME[h.scan] ?? h.scan;
  if (h.missing) return { text: `${name} not set up`, bad: false };
  if (h.error && (h.failed ?? 0) >= (h.ok ?? 0))
    return { text: `${name} ${when(h.failed!)} failed: ${h.error}`, bad: true };
  if (h.stalled && h.stalled > (h.ok ?? 0)) return { text: `${name} stalled since ${when(h.stalled)}`, bad: true };
  if (!h.ok) return { text: `${name} not run yet`, bad: false };
  const counts = Object.entries(h.counts ?? {})
    .map(([k, n]) => `${n} ${n === 1 ? k.replace(/s$/, '') : k}`)
    .join(', ');
  return { text: `${name} ${when(h.ok)}${counts ? ` · ${counts}` : ''}`, bad: false };
}

function ScanLines({ scans, show }: { scans: ScanHealth[]; show: boolean }) {
  const store = useAssistantStore();
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const scan = (name: ScanNowName) => {
    setBusy(name);
    setFailed((f) => ({ ...f, [name]: '' }));
    store
      .scanNow(name)
      .catch((err) => setFailed((f) => ({ ...f, [name]: (err as Error).message })))
      .finally(() => setBusy(null));
  };
  const sorted = Object.keys(SCAN_NAME).flatMap((k) => scans.filter((h) => h.scan === k));
  const rows = sorted.map((h) => ({
    h,
    ...(failed[h.scan] ? { text: `${SCAN_NAME[h.scan]}: ${failed[h.scan]}`, bad: true } : scanText(h)),
  }));
  if (!show && !rows.some((r) => r.bad)) return null;
  return rows.map(({ h, text, bad }) => {
    const label = scanNowLabel(h, busy === h.scan);
    return (
      <div key={h.scan} className={`as-nav-scan${bad ? ' bad' : ''}`}>
        <Tooltip text={text}>
          <span className={open === h.scan ? 'open' : ''} onClick={() => setOpen(open === h.scan ? null : h.scan)}>
            {text}
          </span>
        </Tooltip>
        {label && (
          <Pressable className="as-scan-now" disabled={busy !== null} onClick={() => scan(h.scan as ScanNowName)}>
            {label}
          </Pressable>
        )}
      </div>
    );
  });
}

type SyncLineState = {
  reconnecting: boolean;
  error: string;
  last: number;
  syncing: boolean;
  pending: number;
  saveError: boolean;
};

// The Codex sync status line; Android shows it in Settings (CodexStore.kt syncLine).
export function syncLine(sync: SyncLineState) {
  const waiting = sync.pending ? ` · ${sync.pending} ${sync.pending === 1 ? 'change' : 'changes'} waiting` : '';
  const base = sync.reconnecting
    ? 'Reconnecting to the hub…'
    : sync.error
      ? `Sync failed: ${sync.error}`
      : sync.last
        ? `Synced ${ago(sync.last, ' ago')}`
        : sync.syncing
          ? 'Syncing'
          : 'Not synced yet';
  return base + waiting + (sync.saveError ? ' · Not saved on this device' : '');
}

export function AssistantNav({ onPick }: { onPick?: () => void }) {
  const { list, filter } = useView();
  const store = useAssistantStore();
  const snap = useAssistantData();
  const s = useSplit();
  const { facts, pages } = useCodex();
  const count: Record<List, number> = {
    today: 0,
    tasks: taskCount(s, s.endOfDay),
    summary: 0,
    goals: 0,
    board: 0,
    search: 0,
    meetings: 0,
    jobs: 0,
    wiki: reviewCount(pages, facts),
  };
  const sync = useSyncStatus();
  const status = syncLine(sync);
  const paused = pausedText(sync.paused);
  const [scans, setScans] = useState(false);
  const dot =
    (sync.error && !sync.reconnecting) || sync.saveError ? 'bad' : sync.syncing ? 'busy' : sync.last ? 'ok' : 'off';
  return (
    <nav className="as-nav">
      <RowList label="Lists" className="as-nav-list">
        {LISTS.filter((l) => !l.hidden).map((l) => (
          <Fragment key={l.id}>
            {l.id === 'goals' && <SectionHeader label="Planning" />}
            <ListRow
              size="nav"
              selected={list === l.id}
              aria-label={l.label}
              aria-current={list === l.id ? 'page' : undefined}
              icon={<Icon name={l.icon} color={areaVar(l.id) ?? undefined} />}
              label={l.label}
              trailing={count[l.id] > 0 ? <span className="dl-badge">{count[l.id]}</span> : undefined}
              onClick={() => {
                if (l.id === 'search') openSearch('');
                else setView({ list: l.id, open: null, anchor: null, person: null, tag: null });
                onPick?.();
              }}
            />
          </Fragment>
        ))}
      </RowList>
      <div className="as-nav-show">
        <SectionHeader label="Show" />
        <SegmentedControl
          label="Show work, personal or both"
          className="as-seg"
          value={filter}
          onChange={(f) => setView({ filter: f })}
          options={FILTERS.map((f) => ({ value: f, label: FILTER_LABEL[f] }))}
        />
      </div>
      <div className="as-nav-foot">
        <Tooltip text="Sync now and show each scan">
          <Pressable
            className={`as-nav-sync ${dot}`}
            onClick={() => {
              setScans(true);
              void store.syncNow();
            }}
          >
            <span className="as-dot" aria-hidden />
            <span>{status}</span>
          </Pressable>
        </Tooltip>
        {paused && <div className="as-nav-paused">{paused}</div>}
        <ScanLines scans={sync.scans} show={scans || !!paused} />
      </div>
    </nav>
  );
}

export function AssistantCounts() {
  const s = useSplit();
  const now = useMinute();
  const needsYouRows = useNeedsYou(s, now).rows.length;
  const replyRows = useMemo(() => replyQueue(s.asks, now).length, [s.asks, now]);
  useEffect(() => rowCounts.patch({ needsYouRows, replyRows }), [needsYouRows, replyRows]);
  return null;
}
