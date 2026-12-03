import { useEffect, useMemo, useRef, useState } from 'react';
import { useSyncGate, useAssistantData } from './data';
import { atTime } from './data/tasks/engine';
import { ignoredToday } from './data/tasks/review';
import type { ItemRow } from './data/sync';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Row } from '../ui/Row';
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
import { riskNotes, TodayList } from './overview/TodayList';
import { live } from './data/wiki/wiki';
import { PlanDay } from './overview/PlanDay';
import { GoalsBlock } from './overview/GoalsBlock';
import { NeedsYouSheet } from './overview/NeedsYouSheet';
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
  const openCount = new Set([...openDue, ...openLate].map((r) => r.profile + r.id)).size;
  const todo = [...openDue].sort((a, b) => (atTime(a.at) ?? 0) - (atTime(b.at) ?? 0));
  const key = (r: { profile: string; id: string }) => `${r.profile}:${r.id}`;
  // s.next can have started before today (a running overnight event), so it joins today's meetings.
  const meetings = s.next && !s.meetingsToday.includes(s.next) ? [s.next, ...s.meetingsToday] : s.meetingsToday;
  const pick = upNext(meetings.map((m) => ({ key: key(m), at: m.starts_at ?? null, ends_at: m.ends_at })), todo.map((r) => ({ key: key(r), at: atTime(r.at), status: r.status })), now);
  const next = meetings.find((m) => key(m) === pick.meeting);
  const task = todo.find((r) => key(r) === pick.task);
  const risk = riskNotes([...s.overdue, ...s.today, ...s.later], live(snap.meetings).filter((m) => filter === 'all' || m.profile === filter), minute * 60000);
  const others = s.meetingsToday.filter((m) => m !== next && (m.ends_at ?? m.starts_at!) > now);
  const nextHint = () => {
    const later = s.later.filter((r) => atTime(r.at) != null).sort((a, b) => atTime(a.at)! - atTime(b.at)!)[0];
    const meeting = s.nextLater;
    if (later && (!meeting || atTime(later.at)! < meeting.starts_at!)) return `Nothing today. Next: ${when(atTime(later.at)!)} ${later.title}`;
    return meeting ? `Nothing today. Next: ${when(meeting.starts_at!)} ${meeting.title}` : 'Nothing today';
  };
  return (
    <>
      <CalendarSyncBanner />
      {next || task ? (
        <UpNext meeting={next} task={task} taskFirst={pick.lead === 'task'} now={now} onPrep={onPrep} />
      ) : (
        <EmptyState size="md" icon="pass" title={nextHint()} action={<Button variant="primary" size="sm" onClick={() => setAdding(true)}>New task</Button>} />
      )}
      {count > 0 && (
        <div className="as-group" ref={needsRow}>
          <Row title="Needs you" onClick={() => { track('sheet:needsYou'); setSheet(true); }} trailing={<><span className="badge quiet">{count}</span><Icon name="chevron-right" small /></>} />
        </div>
      )}
      <RunningChats />
      <TodayList meetings={others} overdue={openLate} risk={risk} tasks={task ? todo.filter((r) => r !== task) : todo} now={now} done={s.doneToday.filter((r) => r.status === 'done').length} open={openCount} />
      <MorningCard briefs={snap.briefs} filter={filter} now={now} />
      {!s.overdue.length && !s.today.length && <IdeasBlock tasks={[...s.overdue, ...s.today, ...s.later]} now={now} onAsk={onAsk} />}
      <PlanDay meetings={s.meetingsToday} tasks={todo} now={now} />
      <GoalsBlock items={snap.items} meetings={snap.meetings} filter={filter} now={now} />
      {sheet && <NeedsYouSheet needs={needs} queue={queue} ignored={ignored} now={now} onClose={closeSheet} onAsk={onAsk} />}
      {adding && <AddSheet filter={filter} onClose={() => setAdding(false)} />}
    </>
  );
}
