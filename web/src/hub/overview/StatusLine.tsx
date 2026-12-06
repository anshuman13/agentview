import { useMemo, useState } from 'react';
import { useStore } from '../../app/store';
import { useAssistantData, useAssistantStore, useSyncStatus } from '../data';
import { rowKey, type ItemRow } from '../data/sync';
import { statusTime } from '../tasks/data/engine';
import { FILTER_LABEL, setView, useView } from '../view';
import { FILTERS, pausedText, ScanLines, syncLine } from '../nav';
import { Button, Dialog, ListRow, Pressable, RowList, SectionHeader, SegmentedControl, StateIcon } from '../../ui';
import { describe, ROUTINE_GROUP_LABEL, routineGroups } from '../jobs/schedule';
import { rowAge } from '../../../../shared/chat/sessionRow';
import { readText, saveText } from '../../ui/util';
import { statusFacts } from '../../../../shared/workspace/statusLine';
import { clock, jobName } from '../../../../shared/util';

const SEEN_KEY = 'codex:tasks:seen';
const seenAt = () => Number(readText(SEEN_KEY) ?? 0);
export const markTasksSeen = () => saveText(SEEN_KEY, String(Date.now()));

const added = (items: ItemRow[]) =>
  items.filter((r) => !r.deleted && r.status === 'open' && r.group_name).sort((a, b) => statusTime(b) - statusTime(a));

// Under the Home title: new tasks, running chats and the sync fact; a tap opens the Status sheet.
export function StatusLine() {
  const snap = useAssistantData();
  const sync = useSyncStatus();
  const running = useStore((s) => s.live.filter((c) => c.running).length);
  const [open, setOpen] = useState(false);
  const since = seenAt();
  const facts = statusFacts({
    newTasks: added(snap.items).filter((r) => statusTime(r) > since).length,
    running,
    synced: sync.last ? clock(sync.last) : '',
    paused: pausedText(sync.paused),
    error: sync.reconnecting ? '' : sync.error,
  });
  if (!facts.length) return null;
  return (
    <>
      <div className="ov-status">
        {facts.map((f, i) => (
          <Pressable
            key={f.kind}
            className="ov-status-fact"
            onClick={() => (f.kind === 'tasks' ? setView({ list: 'tasks', open: null }) : setOpen(true))}
          >
            {i > 0 && ' · '}
            {f.text}
          </Pressable>
        ))}
      </div>
      {open && <StatusSheet onClose={() => setOpen(false)} />}
    </>
  );
}

type Tab = 'activity' | 'routines' | 'settings';
const TABS = [
  { value: 'activity', label: 'Activity' },
  { value: 'routines', label: 'Routines' },
  { value: 'settings', label: 'Settings' },
] as const;

export function StatusSheet({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('activity');
  return (
    <Dialog title="Status" heading onClose={onClose} className="ov-status-sheet">
      <SegmentedControl label="Status" block value={tab} onChange={setTab} options={TABS} />
      {tab === 'activity' && <Activity />}
      {tab === 'routines' && <Routines onPick={onClose} />}
      {tab === 'settings' && <StatusSettings />}
    </Dialog>
  );
}

const dayOf = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });

function Activity() {
  const snap = useAssistantData();
  const days = useMemo(() => {
    const jobs = new Map(snap.jobs.map((j) => [j.id, j]));
    const rows = [
      ...added(snap.items).map((r) => ({
        key: rowKey(r),
        at: statusTime(r),
        what: r.title ?? '',
        where: r.group_name ?? '',
      })),
      ...snap.runs.flatMap((r) => {
        const j = r.job_id ? jobs.get(r.job_id) : undefined;
        const at = r.finished_at ?? r.started_at;
        return j && at
          ? [{ key: rowKey(r), at, what: jobName(j), where: r.status === 'error' ? 'Routine failed' : 'Routine' }]
          : [];
      }),
    ]
      .sort((a, b) => b.at - a.at)
      .slice(0, 40);
    const out = new Map<string, typeof rows>();
    for (const r of rows) out.set(dayOf(r.at), [...(out.get(dayOf(r.at)) ?? []), r]);
    return [...out];
  }, [snap.items, snap.runs, snap.jobs]);
  if (!days.length) return <p className="ov-status-empty">Nothing yet</p>;
  return days.map(([day, rows]) => (
    <section key={day}>
      <SectionHeader label={day} />
      <RowList label={day}>
        {rows.map((r) => (
          <ListRow key={r.key} size="nav" label={r.what} description={r.where} />
        ))}
      </RowList>
    </section>
  ));
}

const ROUTINES_SHOWN = 5;

// Routines by state (Running, Planned, Done), each a folding group of rows: state icon, name, the last result muted,
// then the schedule and the age; "Show N more" after 5.
function Routines({ onPick }: { onPick: () => void }) {
  const snap = useAssistantData();
  const { filter } = useView();
  const [shut, setShut] = useState<Set<string>>(new Set());
  const [more, setMore] = useState<Set<string>>(new Set());
  const jobs = snap.jobs
    .filter((j) => !j.deleted && (filter === 'all' || j.profile === filter))
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  const groups = routineGroups(jobs, snap.runs);
  const go = (open: string) => {
    setView({ list: 'jobs', open });
    onPick();
  };
  const flip = (set: typeof setShut, key: string) =>
    set((s) => (s.has(key) ? new Set([...s].filter((k) => k !== key)) : new Set(s).add(key)));
  return (
    <RowList label="Routines" className="ov-routines">
      <ListRow size="nav" icon="blank" label="Autopilot" onClick={() => go('autopilot')} />
      {groups.map(({ group, rows }) => {
        const open = !shut.has(group);
        const shown = more.has(group) ? rows : rows.slice(0, ROUTINES_SHOWN);
        return (
          <section key={group}>
            <SectionHeader
              className="ov-routine-group"
              label={ROUTINE_GROUP_LABEL[group]}
              open={open}
              onToggle={() => flip(setShut, group)}
            />
            {open &&
              shown.map((r) => (
                <ListRow
                  key={rowKey(r.job)}
                  size="nav"
                  icon={<StateIcon state={r.state} />}
                  label={jobName(r.job)}
                  description={r.result || undefined}
                  trailing={
                    <>
                      {describe(r.job.schedule)}
                      {r.at != null && <span className="row-age">{rowAge(r.at, Date.now())}</span>}
                    </>
                  }
                  onClick={() => go(rowKey(r.job))}
                />
              ))}
            {open && rows.length > shown.length && (
              <ListRow
                size="nav"
                className="show-more"
                icon="blank"
                label={`Show ${rows.length - shown.length} more`}
                onClick={() => flip(setMore, group)}
              />
            )}
          </section>
        );
      })}
    </RowList>
  );
}

function StatusSettings() {
  const { filter } = useView();
  const sync = useSyncStatus();
  const store = useAssistantStore();
  return (
    <>
      <SectionHeader label="Show" />
      <SegmentedControl
        label="Show work, personal or both"
        value={filter}
        onChange={(f) => setView({ filter: f })}
        options={FILTERS.map((f) => ({ value: f, label: FILTER_LABEL[f] }))}
      />
      <SectionHeader label="Scans" />
      <ListRow
        size="nav"
        label={syncLine(sync)}
        trailing={
          <Button small onClick={() => void store.syncNow()}>
            Sync now
          </Button>
        }
      />
      <ScanLines scans={sync.scans} show />
    </>
  );
}
