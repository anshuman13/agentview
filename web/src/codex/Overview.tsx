import { useEffect, useMemo, useRef, useState } from 'react';
import { useSyncGate, useAssistantData } from './data';
import { atTime } from './data/tasks/engine';
import { ignoredToday } from './data/tasks/review';
import { rowKey, type ItemRow } from './data/sync';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import { EmptyState } from '../ui/Panel';
import { replyQueue } from './overview/ReplyQueue';
import { useNeedsYouCount } from '../app/shell/counts';
import { track } from '../app/featureUse';
import { useNeedsYou } from './NeedsYou';
import { AddSheet } from './tasks/AddSheet';
import { useView } from './view';
import { when } from './tasks/time';
import type { useSplit } from './tasks/split';
import { UpNext } from './overview/UpNext';
import { upNext } from '../../../shared/overview';
import { unassignedGroups } from '../../../shared/unassigned';
import { riskNotes, TodayList, todayDone } from './overview/TodayList';
import { live } from './data/wiki/wiki';
import { PlanDay } from './overview/PlanDay';
import { GoalsBlock } from './overview/GoalsBlock';
import { NeedsPreview, NeedsYouSheet } from './overview/NeedsYouSheet';
import { RunningChats } from './overview/RunningChats';
import { CalendarSyncBanner } from './overview/CalendarSyncBanner';
import { MorningCard } from './overview/MorningCard';
import { IdeasBlock } from './overview/IdeasBlock';

export { Review } from './overview/Review';

type Split = ReturnType<typeof useSplit>;

// Now first: the next meeting or task, what needs me (a row opening a sheet), what runs and what is left today; the morning brief folds below.
export function Overview({ s, dueToday, onPrep, onAsk }: { s: Split; dueToday: ItemRow[]; onPrep: () => void; onAsk: (r: ItemRow) => void }) {
  const snap = useAssistantData();
  const { filter } = useView();
  const now = Date.now();
  const needs = useNeedsYou(s, now);
  const minute = Math.floor(now / 60000);
  const queue = useMemo(() => replyQueue(s.asks, minute * 60000), [s.asks, minute]);
  const ignored = useMemo(() => ignoredToday(snap.briefs, filter, minute * 60000), [snap.briefs, filter, minute]);
  const count = useNeedsYouCount();
  const [sheet, setSheet] = useState(false);
  const [adding, setAdding] = useState(false);
  const needsRow = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!count) setSheet(false); }, [count]);
  const loading = useSyncGate().loading && !snap.items.length;
  if (loading) return <Skeleton />;
  const closeSheet = () => {
    setSheet(false);
    requestAnimationFrame(() => needsRow.current?.querySelector('button')?.focus({ preventScroll: true }));
  };
  const openDue = dueToday.filter((r) => r.status === 'open');
  const openLate = s.overdue.filter((r) => r.status === 'open');
  const todo = [...openDue].sort((a, b) => (atTime(a.at) ?? 0) - (atTime(b.at) ?? 0));
  const key = (r: { profile: string; id: string }) => `${r.profile}:${r.id}`;
  // s.next can have started before today (a running overnight event), so it joins today's meetings.
  const meetings = s.next && !s.meetingsToday.includes(s.next) ? [s.next, ...s.meetingsToday] : s.meetingsToday;
  const pick = upNext(meetings.map((m) => ({ key: key(m), at: m.starts_at ?? null, ends_at: m.ends_at })), todo.map((r) => ({ key: key(r), at: atTime(r.at), status: r.status })), now);
  const next = meetings.find((m) => key(m) === pick.meeting);
  const task = todo.find((r) => key(r) === pick.task);
  const risk = riskNotes([...s.overdue, ...s.today, ...s.later], live(snap.meetings).filter((m) => filter === 'all' || m.profile === filter), minute * 60000);
  const recent = unassignedGroups(
    s.unassigned.map((r) => ({ key: rowKey(r), meeting: r.meeting_id ? `${r.profile}:${r.meeting_id}` : null, status: r.status })),
    live(snap.meetings).map((m) => ({ key: rowKey(m), title: m.title, starts_at: m.starts_at })),
    now,
  ).filter((g) => !g.old).reduce((n, g) => n + g.keys.length, 0);
  const nextHint = () => {
    const none = todo.length ? 'Nothing timed left today' : 'Nothing today';
    const later = s.later.filter((r) => atTime(r.at) != null).sort((a, b) => atTime(a.at)! - atTime(b.at)!)[0];
    const meeting = s.nextLater;
    if (later && (!meeting || atTime(later.at)! < meeting.starts_at!)) return `${none}. Next: ${when(atTime(later.at)!)} ${later.title}`;
    return meeting ? `${none}. Next: ${when(meeting.starts_at!)} ${meeting.title}` : none;
  };
  return (
    <>
      <CalendarSyncBanner />
      {next || task ? (
        <UpNext meeting={next} task={task} taskFirst={pick.lead === 'task' || pick.lead === 'undated'} undated={!!task && atTime(task.at) == null} now={now} onPrep={onPrep}
          hint={pick.lead === 'undated' && !next && todo.some((r) => atTime(r.at) != null) ? nextHint() : undefined} />
      ) : (
        <EmptyState size="md" icon="pass" title={nextHint()} action={<Button variant="primary" size="sm" onClick={() => setAdding(true)}>New task</Button>} />
      )}
      <div ref={needsRow}>
        <NeedsPreview needs={needs} queue={queue} onSheet={() => { track('sheet:needsYou'); setSheet(true); }} />
      </div>
      <RunningChats />
      <TodayList meetings={meetings} overdue={openLate} risk={risk} tasks={todo} pick={pick} now={now} doneText={todayDone(s.doneToday, dueToday, s.overdue)} unassigned={recent} />
      <MorningCard briefs={snap.briefs} filter={filter} now={now} />
      {!s.overdue.length && !s.today.length && <IdeasBlock tasks={[...s.overdue, ...s.today, ...s.later]} now={now} onAsk={onAsk} />}
      <PlanDay meetings={s.meetingsToday} tasks={todo} now={now} />
      <GoalsBlock items={snap.items} meetings={snap.meetings} filter={filter} now={now} />
      {sheet && <NeedsYouSheet needs={needs} queue={queue} ignored={ignored} now={now} onClose={closeSheet} onAsk={onAsk} />}
      {adding && <AddSheet filter={filter} onClose={() => setAdding(false)} />}
    </>
  );
}
