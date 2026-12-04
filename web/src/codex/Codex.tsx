import { Suspense, useCallback, useLayoutEffect, useRef, useState } from 'react';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { codexMeetings, useAssistant, useSyncGate } from './data';
import { ask, askText } from './data/ask/ask';
import { reviewedSince } from './data/tasks/engine';
import { queued } from './overview/ReplyQueue';
import { greeting } from './tasks/days';
import { dropOnDay, dropRow as dropRowTo, moveOverdue } from './tasks/rowMoves';
import { STRIP, WeekStrip } from './tasks/WeekStrip';
import { WeekBoard } from './tasks/WeekBoard';
import { weekStrip } from '../../../shared/taskDays';
import { atTime } from './data/tasks/engine';
import { dayLabel } from './tasks/days';
import { CodexHead } from './CodexHead';
import { useHubLifecycle } from './useHubLifecycle';
import { rowKey, type ItemRow } from './data/sync';
import type { BulkKind } from './useActions';
import { Icon } from '../ui/Icon';
import { EmptyState } from '../ui/Panel';
import { Button, IconButton } from '../ui/Button';
import { Section, sectionCount } from '../ui/Section';
import { haptic } from '../ui/haptic';
import { openSearch, searchRun, setTasksLayout, setView, tasksLayout, takeSearchQuery, showSnack, useSpotBack, useView } from './view';
import { when } from './tasks/time';
import { Composer, prepText } from './AskBar';
import { AddSheet } from './tasks/AddSheet';
import { TagPage } from './tasks/TagPage';
import { useActions } from './tasks/Task';
import { DayGroup, TaskList, type Day } from './tasks/TaskGroup';
import { UnassignedSection } from './tasks/UnassignedGroup';
import { Overview, Review } from './Overview';
import { useSplit } from './tasks/split';
import { dayGroups } from './tasks/dayGroups';
import { DoneBadge, todayDone } from './overview/TodayList';
import { BulkBar } from './tasks/BulkBar';
import { RecentQueries, rememberFound, SearchBar, SearchResults, TaskChips, useTaskSearch } from './tasks/TaskSearch';
import { TasksMenu } from './tasks/TasksMenu';
import { pickable, useTaskSelection } from './tasks/useTaskSelection';
import { ListsDrawer, LockedCodex } from './CodexChrome';
import { LISTS } from './nav';
import { useDrag, type Drop } from './gestures/drag';
import { usePullRefresh, useScrolledHeader } from './gestures/usePullRefresh';
import { Skeleton } from '../ui/Skeleton';
import { prefetch } from '../app/lazy';
import { useNarrow } from '../app/shell/useNarrow';
import '../styles/features/assistant.css';
import '../styles/features/overview.css';
import { UNTITLED } from '../../../shared/util';
import { syncedAt } from '../../../shared/syncText';

const TaskEditor = prefetch(() => import('./tasks/editor/TaskEditor').then((m) => m.TaskEditor));
const Wiki = prefetch(() => import('./wiki/Wiki').then((m) => m.Wiki));
const Jobs = prefetch(() => import('./jobs/Jobs').then((m) => m.Jobs));
const Summary = prefetch(() => import('./summary/Summary').then((m) => m.Summary));
const GoalsPage = prefetch(() => import('./tasks/GoalsPage').then((m) => m.GoalsPage));
const Search = prefetch(() => import('./Search').then((m) => m.Search));
const Meetings = prefetch(() => import('./meetings/Meetings').then((m) => m.Meetings));

const DAY = 86400_000;

function SpotBack({ scroller }: { scroller: React.RefObject<HTMLElement | null> }) {
  useSpotBack(scroller, 'tasks');
  return null;
}

export function Assistant() {
  const { store, snap } = useAssistant();
  const { list, filter, open, tag } = useView();
  const isNarrow = useNarrow();
  const layout = tasksLayout.use();
  // Desktop has no Search page: a stored or picked Search list opens the header field on Overview.
  useLayoutEffect(() => {
    if (list === 'search' && !isNarrow) openSearch(takeSearchQuery());
  }, [list, isNarrow]);
  const s = useSplit();
  const root = useRef<HTMLDivElement>(null);
  const [drawer, setDrawer] = useState<false | 'open' | 'leaving'>(false);
  const [adding, setAdding] = useState<boolean | number>(false);
  const [olderOpen, setOlderOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [query, setQuery] = useTaskSearch(list, root);
  const { picked, setPicked, toggle } = useTaskSelection(list, snap.items, [list, filter, query != null], () => setAdding(true));
  const scroller = useRef<HTMLDivElement>(null);
  const act = useActions();
  const { drag, start } = useDrag<ItemRow>((row, d) => dropRow(row, d), scroller, 'row', (row) => {
    if (!pickable(row)) return;
    haptic('tap');
    setPicked(new Set([row.profile + row.id]));
  });
  const view = list === 'today' || list === 'tasks';
  const ptr = usePullRefresh(scroller, () => store.syncNow(), view);
  useScrolledHeader(scroller, view);

  const ready = snap.phase === 'ready';
  const { calError, retryCalendar } = useHubLifecycle(store, ready, root);

  // An item moved to the other profile keeps its id, so the open task follows it.
  const current = list === 'tasks' && open ? snap.items.find((r) => rowKey(r) === open && !r.deleted) ?? snap.items.find((r) => r.id === open.slice(open.indexOf(':') + 1) && !r.deleted) : undefined;
  const close = useCallback(() => setView({ open: null }), []);
  const askAbout = (r: ItemRow) => ask(askText('Help me with this item.', r.profile, snap.items, r, codexMeetings(snap.meetings)), r.profile);
  const gate = useSyncGate();
  const loading = gate.loading && !snap.items.length;
  const heading = list === 'today' ? `${greeting()}, ${new Date().toLocaleDateString([], { weekday: 'short', day: 'numeric' })}` : LISTS.find((l) => l.id === list)!.label;

  if (!ready) return <LockedCodex root={root} snap={snap} store={store} />;

  const leaveDrawer = () => setDrawer((d) => (d === 'open' && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'leaving' : d && d !== 'open' ? d : false));
  const drawerSheet = drawer && <ListsDrawer leaving={drawer === 'leaving'} leave={leaveDrawer} close={() => setDrawer(false)} />;

  if (current) {
    return (
      <div className="assistant wide" ref={root}>
        <Suspense fallback={<Skeleton />}>
          <TaskEditor key={rowKey(current)} row={current} onClose={close} onAsk={askAbout} />
        </Suspense>
        {drawerSheet}
      </div>
    );
  }

  if (list === 'tasks' && tag) return <TagPage tag={tag} />;

  if (list !== 'today' && list !== 'tasks') {
    const Page = { wiki: Wiki, meetings: Meetings, jobs: Jobs, summary: Summary, goals: GoalsPage, search: Search }[list];
    return (
      <div className="assistant wide" ref={root}>
        <Suspense fallback={<Skeleton />}><Page key={list === 'search' ? searchRun() : list} onMenu={() => setDrawer('open')} /></Suspense>
        {drawerSheet}
      </div>
    );
  }

  const now = Date.now();
  const { days, dueToday, nodate, startOfDay } = dayGroups(s, now, !!drag);
  function dropRow(row: ItemRow, d: Drop) {
    if (d.section.startsWith(STRIP)) {
      const day = Number(d.section.slice(STRIP.length));
      dropOnDay(act, row, day, day === startOfDay ? 'Today' : dayLabel(day, now));
    } else dropRowTo(act, days, startOfDay, row, d);
  }
  const cells = list === 'tasks' ? weekStrip([...s.today, ...s.later].map((r) => ({ key: rowKey(r), at: atTime(r.at), status: r.status, rank: r.rank })), s.meetings.map((m) => ({ key: rowKey(m), at: m.starts_at ?? null })), now) : [];
  const chosen = picked ? snap.items.filter((r) => pickable(r) && picked.has(r.profile + r.id)) : [];
  const bulk = (kind: BulkKind) => { act.bulk(chosen, kind); setPicked(null); };
  const openRow = (r: ItemRow) => picked ? pickable(r) && toggle(r.profile + r.id) : setView({ open: rowKey(r) });
  const rows = (rs: ItemRow[], key?: string, droppable = true, mark?: string, onOpen = openRow) => <TaskList rows={rs} sectionKey={key} droppable={droppable} mark={mark} drag={drag} picked={picked} onOpen={onOpen} start={start} />;
  const doneText = todayDone(s.doneToday, dueToday, s.overdue);
  const section = (d: Day) => <DayGroup key={d.key} d={d} action={d.key === 'today' && doneText && <DoneBadge text={doneText} />} drag={drag} picked={picked} onOpen={openRow} start={start} />;
  const review = s.review.filter((r) => !queued(r));
  const fresh = review.filter((r) => now - reviewedSince(r) < DAY);
  const older = review.filter((r) => now - reviewedSince(r) >= DAY);
  const empty = !s.overdue.length && days.every((d) => !d.rows.length) && !review.length;
  const nextLater = s.nextLater;
  const board = list === 'tasks' && layout === 'board' && query == null && !picked;
  const showRest = (key: 'later' | 'nodate') => {
    setTasksLayout('list');
    requestAnimationFrame(() => scroller.current?.querySelector(`#tasks-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const synced = <span className="as-synced">{syncedAt(gate.last, now)}</span>;
  return (
    <div className={`assistant${list === 'tasks' ? ' tasks' : ''}${board ? ' board' : ''}`} ref={root}>
      <CodexHead title={heading} area={list} greeting={list === 'today'} onMenu={() => setDrawer('open')}
        search={list === 'tasks' && query != null && <SearchBar query={query} setQuery={setQuery} />}
        action={list === 'tasks' && query == null && !picked && <IconButton className="desktop-only" icon="add" label="Add task" onClick={() => setAdding(true)} />}
        menu={list === 'tasks' && query == null && !picked && <TasksMenu onSearch={() => setQuery('')} onSelect={() => setPicked(new Set())} />} />
      {gate.reconnecting && <div className="as-error muted"><Icon name="sync" small /> Reconnecting to the hub…{synced}</div>}
      {gate.error && !gate.reconnecting && <button className="as-error" onClick={() => store.syncNow()}><Icon name="warning" small /> Sync failed: {gate.error}. Your changes are kept on this device.{synced}</button>}
      {calError && <div className="as-error"><Icon name="warning" small /> Calendar not updated <span title={calError} aria-label={calError}><Icon name="info" small /></span> · <Button variant="plain" size="sm" onClick={() => void retryCalendar()}>Retry</Button></div>}

      {list === 'tasks' && query == null && !picked && !board && <WeekStrip cells={cells} days={days} drag={drag} scroller={scroller} />}
      <div className="as-ptr" ref={ptr} aria-hidden><Icon name="refresh" /></div>
      <div className={`as-scroll${list === 'today' ? ' ov-page' : ''}${drag ? ' dragging' : ''}`} ref={scroller}>
        {list === 'today' && <Overview s={s} dueToday={[...dueToday, ...nodate]} onAsk={askAbout} onPrep={() => ask(askText(prepText(s.next!), s.next!.profile, snap.items, undefined, codexMeetings(snap.meetings)), s.next!.profile)} />}
        {list === 'tasks' && query != null && <TaskChips query={query} onChange={setQuery} />}
        {list === 'tasks' && query != null && <RecentQueries query={query} picking={!!picked} onQuery={setQuery} />}
        {list === 'tasks' && query?.trim() && <SearchResults query={query} rows={(rs, key, droppable, mark) => rows(rs, key, droppable, mark, (r) => (picked || rememberFound(query, r), openRow(r)))} />}
        {list === 'tasks' && !query?.trim() && (
          <>
            {board && <WeekBoard tasks={[...s.overdue, ...s.today, ...s.later]} meetings={s.meetings} now={now} drag={drag} onOpen={openRow} start={start} onRest={showRest} />}
            {!board && s.overdue.length > 0 && (
              <section>
                <Section label="Overdue" count={sectionCount(s.overdue.length)} action={!picked && <Button variant="quiet" size="sm" onClick={() => moveOverdue(act, s.overdue, startOfDay)}>Move all to today</Button>} />
                {rows(s.overdue, 'overdue', false)}
              </section>
            )}
            {!board && section(days[0])}
            <Review rows={fresh} />
            {older.length > 0 && (
              <section>
                <Section label="Older to review" count={sectionCount(older.length)} open={olderOpen} onToggle={() => setOlderOpen((v) => !v)} />
                {olderOpen && <Review rows={older} />}
              </section>
            )}
            {!board && days.slice(1).map(section)}
            <UnassignedSection rows={s.unassigned} dropped={s.dropped} now={now} />
            {loading ? <Skeleton /> : empty && (
              <EmptyState size="md" icon="pass" title={nextLater ? `All clear. Next: ${when(nextLater.starts_at!)} ${nextLater.title}` : 'All clear'} />
            )}
            {s.doneToday.length > 0 && (
              <section>
                <Section label="Done" count={s.doneToday.length} open={doneOpen} onToggle={() => setDoneOpen((v) => !v)} action={doneOpen && <Button variant="quiet" size="sm" onClick={() => act.bulk(s.doneToday, 'clear')}>Clear</Button>} />
                {doneOpen && rows(s.doneToday)}
              </section>
            )}
          </>
        )}
        {list === 'tasks' && query == null && !drag && !picked && <button className="as-fab" aria-label="Add task" title="Add task" onClick={() => setAdding(true)} onContextMenu={(e) => { e.preventDefault(); setAdding(Date.now()); }}><Icon name="add" /></button>}
      </div>
      {list === 'tasks' && <SpotBack scroller={scroller} />}

      {drag && <div className="as-ghost" style={{ transform: `translate(${drag.x}px, ${drag.y}px)` }}>{drag.title || UNTITLED}</div>}
      {picked ? <BulkBar count={picked.size} enabled={chosen.length > 0} bulk={bulk} cancel={() => setPicked(null)} /> : <Composer items={snap.items} next={s.next} filter={filter} />}
      {adding !== false && <AddSheet filter={filter} voice={typeof adding === 'number' ? adding : undefined} onClose={() => setAdding(false)} />}
      {drawerSheet}
    </div>
  );
}
