import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSyncGate, useAssistantData, useAssistantStore } from './data';
import { atTime } from './data/tasks/engine';
import { ignoredToday } from './data/tasks/review';
import { rowKey, type ItemRow } from './data/sync';
import { Button, EmptyState, Skeleton } from '../ui';
import { replyQueue } from './overview/ReplyQueue';
import { useNeedsYouCount } from '../app/shell/statusbar/counts';
import { track } from '../app/featureUse';
import { useNeedsYou } from './NeedsYou';
import { AddSheet } from './tasks/AddSheet';
import { useView } from './view';
import { when } from './tasks/week/time';
import { taskTitle } from './tasks/taskMeta';
import type { useSplit } from './tasks/split';
import { UpNext } from './overview/UpNext';
import { needsCap, upNext, upNextRows } from '../../../shared/workspace/overview';
import { unassignedGroups } from '../../../shared/tasks/unassigned';
import { riskNotes, TodayList, todayDone } from './overview/TodayList';
import { live } from './data/wiki/wiki';
import { PlanDay } from './overview/PlanDay';
import { GoalsBlock } from './overview/GoalsBlock';
import { CLOSED, NeedsYouSheet, askKey, confirmOps, needRow, type Confirm } from './overview/NeedsYouSheet';
import { RunningChats } from './overview/RunningChats';
import { CalendarSyncNotice } from './overview/CalendarSyncNotice';
import { MorningCard } from './overview/MorningCard';
import { IdeasBlock, ideasShown } from './overview/IdeasBlock';
import { meetingTitle } from '../../../shared/util';

export { Review } from './overview/Review';

type Split = ReturnType<typeof useSplit>;

// Now first: Up next with what needs me (more in a sheet) then the next meeting or task, what runs and what is left today; the morning brief folds below.
const onResize = (cb: () => void) => {
  addEventListener('resize', cb);
  return () => removeEventListener('resize', cb);
};
const width = () => (typeof innerWidth === 'number' ? innerWidth : 1280);
const useNeedsCap = () =>
  useSyncExternalStore(
    onResize,
    () => needsCap(width()),
    () => needsCap(1280),
  );

export function Overview({
  s,
  dueToday,
  onPrep,
  onAsk,
}: {
  s: Split;
  dueToday: ItemRow[];
  onPrep: () => void;
  onAsk: (r: ItemRow) => void;
}) {
  const snap = useAssistantData();
  const cap = useNeedsCap();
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
  const store = useAssistantStore();
  const [confirm, setConfirm] = useState<Confirm>(CLOSED);
  const ops = useMemo(() => confirmOps(setConfirm, (id, edited, text) => store.sendReply(id, edited, text)), [store]);
  useEffect(() => {
    if (!count) setSheet(false);
  }, [count]);
  const loading = useSyncGate().loading && !snap.items.length;
  if (loading) return <Skeleton />;
  const closeSheet = () => {
    setSheet(false);
    requestAnimationFrame(() =>
      needsRow.current?.querySelector<HTMLElement>('.ov-ask button')?.focus({ preventScroll: true }),
    );
  };
  const openDue = dueToday.filter((r) => r.status === 'open');
  const openLate = s.overdue.filter((r) => r.status === 'open');
  const todo = [...openDue].sort((a, b) => (atTime(a.at) ?? 0) - (atTime(b.at) ?? 0));
  const key = (r: { profile: string; id: string }) => `${r.profile}:${r.id}`;
  // s.next can have started before today (a running overnight event), so it joins today's meetings.
  const meetings = s.next && !s.meetingsToday.includes(s.next) ? [s.next, ...s.meetingsToday] : s.meetingsToday;
  const pick = upNext(
    meetings.map((m) => ({ key: key(m), at: m.starts_at ?? null, ends_at: m.ends_at })),
    todo.map((r) => ({ key: key(r), at: atTime(r.at), status: r.status })),
    now,
  );
  const next = meetings.find((m) => key(m) === pick.meeting);
  const task = todo.find((r) => key(r) === pick.task);
  const up = upNextRows(
    needs.rows.map((x) => ({ key: x.keys[0], kind: x.kind })),
    queue.map((r) => ({ key: askKey(r) })),
    pick,
    cap,
  );
  const openSheet = () => {
    track('sheet:needsYou');
    setSheet(true);
  };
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
  const nextHint = () => {
    const none = todo.length ? 'Nothing timed left today' : 'Nothing today';
    const later = s.later.filter((r) => atTime(r.at) != null).sort((a, b) => atTime(a.at)! - atTime(b.at)!)[0];
    const meeting = s.nextLater;
    if (later && (!meeting || atTime(later.at)! < meeting.starts_at!))
      return `${none}. Next: ${when(atTime(later.at)!)} ${taskTitle(later)}`;
    return meeting
      ? `${none}. Next: ${when(meeting.starts_at!, undefined, false, true)} ${meetingTitle(meeting)}`
      : none;
  };
  return (
    <>
      <CalendarSyncNotice />
      {up.rows.length ? (
        <div ref={needsRow}>
          <UpNext
            rows={up.rows}
            count={up.count}
            need={(k) => needRow(k, needs, queue, openSheet, confirm, ops)}
            onMore={openSheet}
            meeting={next}
            task={task}
            undated={!!task && atTime(task.at) == null}
            now={now}
            onPrep={onPrep}
            hint={
              !next && !task
                ? nextHint()
                : pick.lead === 'undated' && !next && todo.some((r) => atTime(r.at) != null)
                  ? nextHint()
                  : undefined
            }
          />
        </div>
      ) : (
        <EmptyState
          look="line"
          title={nextHint()}
          action={
            <Button variant="primary" small onClick={() => setAdding(true)}>
              New task
            </Button>
          }
        />
      )}
      <RunningChats />
      <TodayList
        meetings={meetings}
        overdue={openLate}
        risk={risk}
        tasks={todo}
        pick={pick}
        now={now}
        doneText={todayDone(s.doneToday, dueToday, s.overdue)}
        unassigned={recent}
      />
      <MorningCard briefs={snap.briefs} filter={filter} now={now} />
      {ideasShown(s) && <IdeasBlock tasks={[...s.overdue, ...s.today, ...s.later]} now={now} onAsk={onAsk} />}
      <PlanDay meetings={s.meetingsToday} tasks={todo} now={now} />
      <GoalsBlock items={snap.items} meetings={snap.meetings} filter={filter} now={now} />
      {sheet && (
        <NeedsYouSheet needs={needs} queue={queue} ignored={ignored} now={now} onClose={closeSheet} onAsk={onAsk} />
      )}
      {adding && <AddSheet filter={filter} onClose={() => setAdding(false)} />}
    </>
  );
}
