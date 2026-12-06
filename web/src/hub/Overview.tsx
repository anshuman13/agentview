import { useState } from 'react';
import { useSyncGate, useAssistantData } from './data';
import { atTime } from './tasks/data/engine';
import { rowKey, type ItemRow } from './data/sync';
import { EmptyState, Skeleton } from '../ui';
import { useView } from './view';
import type { useSplit } from './tasks/split';
import { todayRows } from '../../../shared/workspace/overview';
import { unassignedGroups } from '../../../shared/tasks/unassigned';
import { riskNotes, TodayList, todayDone } from './overview/TodayList';
import { live, type Brief } from './wiki/data/wiki';
import { PlanDay } from './overview/PlanDay';
import { CalendarSyncNotice } from './overview/CalendarSyncNotice';
import { MorningSheet, useMorningHeadline, useMornings } from './overview/MorningCard';
import { IdeasBlock } from './overview/IdeasBlock';
import { StatusLine } from './overview/StatusLine';

export { Review } from './overview/Review';

type Split = ReturnType<typeof useSplit>;

const NO_PICK = { meeting: null, task: null, lead: null };

// Home: Today only, the unread morning brief as its first row; with nothing for today one line and up to 3 Ideas.
// Plan your day opens from the header's More menu (planning).
export function Overview({
  s,
  dueToday,
  onAsk,
  planning,
  onPlanned,
}: {
  s: Split;
  dueToday: ItemRow[];
  onAsk: (r: ItemRow) => void;
  planning: boolean;
  onPlanned: () => void;
}) {
  const snap = useAssistantData();
  const { filter } = useView();
  const now = Date.now();
  const minute = Math.floor(now / 60000);
  const { unread, opened } = useMornings(snap.briefs, filter, now);
  const headline = useMorningHeadline(unread[0], now);
  const [reading, setReading] = useState<Brief[] | null>(null);
  const loading = useSyncGate().loading && !snap.items.length;
  if (loading) return <Skeleton />;
  const openDue = dueToday.filter((r) => r.status === 'open');
  const openLate = s.overdue.filter((r) => r.status === 'open');
  const todo = [...openDue].sort((a, b) => (atTime(a.at) ?? 0) - (atTime(b.at) ?? 0));
  const key = (r: { profile: string; id: string }) => `${r.profile}:${r.id}`;
  // s.next can have started before today (a running overnight event), so it joins today's meetings.
  const meetings = s.next && !s.meetingsToday.includes(s.next) ? [s.next, ...s.meetingsToday] : s.meetingsToday;
  const risk = riskNotes(
    [...s.overdue, ...s.today, ...s.later],
    live(snap.meetings).filter((m) => filter === 'all' || m.profile === filter),
    minute * 60000,
  );
  const recent = unassignedGroups(
    s.unassigned.map((r) => ({
      key: rowKey(r),
      meeting: r.meeting_id ? `${r.profile}:${r.meeting_id}` : null,
      status: r.status,
    })),
    live(snap.meetings).map((m) => ({ key: rowKey(m), title: m.title, starts_at: m.starts_at })),
    now,
  )
    .filter((g) => !g.old)
    .reduce((n, g) => n + g.keys.length, 0);
  const plain = (r: ItemRow) => ({ key: key(r), at: atTime(r.at), status: r.status });
  const entries = todayRows(
    openLate.map(plain),
    meetings.map((m) => ({ key: key(m), at: m.starts_at ?? null, ends_at: m.ends_at })),
    todo.map(plain),
    NO_PICK,
    now,
    recent,
    unread.length > 0,
  );
  const empty = !entries.some((x) => !('count' in x));
  const read = () => {
    setReading(unread);
    opened(unread);
  };
  return (
    <>
      <StatusLine />
      <CalendarSyncNotice />
      <TodayList
        entries={entries}
        meetings={meetings}
        overdue={openLate}
        risk={risk}
        tasks={todo}
        now={now}
        doneText={todayDone(s.doneToday, dueToday, s.overdue)}
        brief={{ meta: headline, onOpen: read }}
      />
      {empty && (
        <>
          <EmptyState look="line" title="Nothing for today" />
          <IdeasBlock tasks={[...s.overdue, ...s.today, ...s.later]} now={now} onAsk={onAsk} />
        </>
      )}
      {planning && <PlanDay meetings={s.meetingsToday} tasks={todo} now={now} onClose={onPlanned} />}
      {reading && <MorningSheet briefs={reading} filter={filter} now={now} onClose={() => setReading(null)} />}
    </>
  );
}
