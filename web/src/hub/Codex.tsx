import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { codexMeetings, useAssistant, useSyncGate } from './data';
import { ask, askText } from './ask/data/ask';
import { reviewedSince } from './tasks/data/engine';
import { queued } from './overview/ReplyQueue';
import { greeting } from './tasks/week/days';
import { dropOnDay, dropRow as dropRowTo } from './tasks/rowMoves';
import { STRIP, WeekStrip } from './tasks/week/WeekStrip';
import { weekStrip } from '../../../shared/tasks/taskDays';
import { atTime } from './tasks/data/engine';
import { dayLabel } from './tasks/week/days';
import { CodexHead } from './CodexHead';
import { useHubLifecycle } from './useHubLifecycle';
import { rowKey, type ItemRow } from './data/sync';
import type { BulkKind } from './useActions';
import { Icon } from '../ui/Icon';
import { cssVars, IconButton, Pressable, Skeleton, Tooltip } from '../ui';
import {
  openSearch,
  searchRun,
  setTasksLayout,
  setView,
  tasksLayout,
  weekShown,
  takeSearchQuery,
  useSpotBack,
  useView,
} from './view';
import { Composer } from './AskBar';
import { HomeMenu } from './overview/HomeMenu';
import { AddSheet } from './tasks/AddSheet';
import { TagPage } from './tasks/TagPage';
import { useActions } from './tasks/Task';
import { DayGroup, TaskList, type Day } from './tasks/TaskGroup';
import { Overview } from './Overview';
import { markTasksSeen } from './overview/StatusLine';
import { SyncNotices, TaskSections } from './AssistantSections';
import { useSplit } from './tasks/split';
import { dayGroups } from './tasks/week/dayGroups';
import { DoneBadge, todayDone } from './overview/TodayList';
import { BulkBar } from './tasks/BulkBar';
import { RecentQueries, rememberFound, SearchBar, SearchResults, TaskChips, useTaskSearch } from './tasks/TaskSearch';
import { TasksMenu } from './tasks/TasksMenu';
import { pickable, useTaskSelection } from './tasks/useTaskSelection';
import { ListsDrawer, LockedCodex } from './CodexChrome';
import { LISTS } from './nav';
import { assistantPage } from './codexLogic';
import { useDrag, type Drop } from './gestures/drag';
import { useScrolledHeader } from './scrolledHeader';
import { prefetch } from '../app/lazy';
import '../styles/features/assistant.css';
import '../styles/features/overview.css';
import { UNTITLED } from '../../../shared/util';

const TaskEditor = prefetch(() => import('./tasks/editor/TaskEditor').then((m) => m.TaskEditor));
const Wiki = prefetch(() => import('./wiki/Wiki').then((m) => m.Wiki));
const Jobs = prefetch(() => import('./jobs/Jobs').then((m) => m.Jobs));
const Summary = prefetch(() => import('./summary/Summary').then((m) => m.Summary));
const BoardPage = prefetch(() => import('./board/Board').then((m) => m.BoardPage));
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
  const layout = tasksLayout.use();
  const week = weekShown.use();
  // Desktop has no Search page: a stored or picked Search list opens the header field on Overview.
  useLayoutEffect(() => {
    if (list === 'search') openSearch(takeSearchQuery());
  }, [list]);
  const s = useSplit();
  const root = useRef<HTMLDivElement>(null);
  const [drawer, setDrawer] = useState<false | 'open' | 'leaving'>(false);
  const [adding, setAdding] = useState<boolean | number>(false);
  const [olderOpen, setOlderOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [planning, setPlanning] = useState(false);
  const endPlan = useCallback(() => setPlanning(false), []);
  const [query, setQuery] = useTaskSearch(list, root);
  const { picked, setPicked, toggle } = useTaskSelection(list, snap.items, [list, filter, query != null], () =>
    setAdding(true),
  );
  const scroller = useRef<HTMLDivElement>(null);
  const act = useActions();
  const { drag, start } = useDrag<ItemRow>(
    (row, d) => dropRow(row, d),
    scroller,
    'row',
    (row) => {
      if (!pickable(row)) return;
      setPicked(new Set([row.profile + row.id]));
    },
  );
  const view = list === 'today' || list === 'tasks';
  useEffect(() => {
    if (list === 'tasks') markTasksSeen();
  }, [list]);
  useScrolledHeader(scroller, view);

  const ready = snap.phase === 'ready';
  const { calError, retryCalendar } = useHubLifecycle(store, ready, root);

  const page = assistantPage(ready, list, open, tag, snap.items);
  const close = useCallback(() => setView({ open: null }), []);
  const askAbout = (r: ItemRow) =>
    ask(askText('Help me with this item.', r.profile, snap.items, r, codexMeetings(snap.meetings)), r.profile);
  const gate = useSyncGate();
  const loading = gate.loading && !snap.items.length;
  const heading =
    list === 'today'
      ? `${greeting()}, ${new Date().toLocaleDateString([], { weekday: 'short', day: 'numeric' })}`
      : LISTS.find((l) => l.id === list)!.label;

  if (page.kind === 'locked') return <LockedCodex root={root} snap={snap} store={store} />;

  const leaveDrawer = () =>
    setDrawer((d) =>
      d === 'open' && !matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'leaving'
        : d && d !== 'open'
          ? d
          : false,
    );
  const drawerSheet = drawer && (
    <ListsDrawer leaving={drawer === 'leaving'} leave={leaveDrawer} close={() => setDrawer(false)} />
  );

  if (page.kind === 'editor') {
    return (
      <div className="assistant wide" ref={root}>
        <Suspense fallback={<Skeleton />}>
          <TaskEditor key={rowKey(page.row)} row={page.row} onClose={close} onAsk={askAbout} />
        </Suspense>
        {drawerSheet}
      </div>
    );
  }

  if (page.kind === 'tag') return <TagPage tag={page.tag} />;

  if (page.kind === 'page') {
    const Page = {
      wiki: Wiki,
      meetings: Meetings,
      jobs: Jobs,
      summary: Summary,
      board: BoardPage,
      search: Search,
    }[page.list];
    return (
      <div className="assistant wide" ref={root}>
        <Suspense fallback={<Skeleton />}>
          <Page key={page.list === 'search' ? searchRun() : page.list} onMenu={() => setDrawer('open')} />
        </Suspense>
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
  const cells =
    list === 'tasks' && week
      ? weekStrip(
          [...s.today, ...s.later].map((r) => ({ key: rowKey(r), at: atTime(r.at), status: r.status, rank: r.rank })),
          s.meetings.map((m) => ({ key: rowKey(m), at: m.starts_at ?? null })),
          now,
        )
      : [];
  const chosen = picked ? snap.items.filter((r) => pickable(r) && picked.has(r.profile + r.id)) : [];
  const bulk = (kind: BulkKind) => {
    act.bulk(chosen, kind);
    setPicked(null);
  };
  const openRow = (r: ItemRow) => (picked ? pickable(r) && toggle(r.profile + r.id) : setView({ open: rowKey(r) }));
  const rows = (rs: ItemRow[], key?: string, droppable = true, mark?: string, onOpen = openRow) => (
    <TaskList
      rows={rs}
      sectionKey={key}
      droppable={droppable}
      mark={mark}
      drag={drag}
      picked={picked}
      onOpen={onOpen}
      start={start}
    />
  );
  const doneText = todayDone(s.doneToday, dueToday, s.overdue);
  const section = (d: Day) => (
    <DayGroup
      key={d.key}
      d={d}
      action={d.key === 'today' && doneText && <DoneBadge text={doneText} />}
      drag={drag}
      picked={picked}
      onOpen={openRow}
      start={start}
    />
  );
  const review = s.review.filter((r) => !queued(r));
  const fresh = review.filter((r) => now - reviewedSince(r) < DAY);
  const older = review.filter((r) => now - reviewedSince(r) >= DAY);
  const board = list === 'tasks' && layout === 'board' && query == null && !picked;
  const empty = !board && !s.overdue.length && days.every((d) => !d.rows.length) && !review.length;
  const showRest = (key: 'later' | 'nodate') => {
    setTasksLayout('list');
    requestAnimationFrame(() =>
      scroller.current?.querySelector(`#tasks-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
  };
  return (
    <div
      className={`assistant${list === 'tasks' ? ' tasks' : list === 'today' ? ' home' : ''}${board ? ' board' : ''}`}
      ref={root}
    >
      <CodexHead
        title={heading}
        onMenu={() => setDrawer('open')}
        search={list === 'tasks' && query != null && <SearchBar query={query} setQuery={setQuery} />}
        action={
          list === 'tasks' &&
          query == null &&
          !picked && <IconButton icon="add" label="Add task" onClick={() => setAdding(true)} />
        }
        menu={
          list === 'today' ? (
            <HomeMenu onPlan={() => setPlanning(true)} />
          ) : (
            list === 'tasks' &&
            query == null &&
            !picked && <TasksMenu onSearch={() => setQuery('')} onSelect={() => setPicked(new Set())} />
          )
        }
      />
      <SyncNotices gate={gate} store={store} calError={calError} retryCalendar={retryCalendar} now={now} />

      {list === 'tasks' && week && query == null && !picked && !board && (
        <WeekStrip cells={cells} days={days} drag={drag} scroller={scroller} />
      )}
      <div className={`as-scroll${list === 'today' ? ' ov-page' : ''}${drag ? ' dragging' : ''}`} ref={scroller}>
        {list === 'today' && (
          <Overview
            s={s}
            dueToday={[...dueToday, ...nodate]}
            onAsk={askAbout}
            planning={planning}
            onPlanned={endPlan}
          />
        )}
        {list === 'tasks' && query != null && <TaskChips query={query} onChange={setQuery} />}
        {list === 'tasks' && query != null && <RecentQueries query={query} picking={!!picked} onQuery={setQuery} />}
        {list === 'tasks' && query?.trim() && (
          <SearchResults
            query={query}
            rows={(rs, key, droppable, mark) =>
              rows(rs, key, droppable, mark, (r) => (picked || rememberFound(query, r), openRow(r)))
            }
          />
        )}
        {list === 'tasks' && !query?.trim() && (
          <TaskSections
            s={s}
            days={days}
            startOfDay={startOfDay}
            now={now}
            board={board}
            loading={loading}
            empty={empty}
            fresh={fresh}
            older={older}
            picked={picked}
            drag={drag}
            act={act}
            rows={rows}
            section={section}
            openRow={openRow}
            start={start}
            onRest={showRest}
            olderToggle={{ open: olderOpen, onToggle: () => setOlderOpen((v) => !v) }}
            doneToggle={{ open: doneOpen, onToggle: () => setDoneOpen((v) => !v) }}
          />
        )}
        {list === 'tasks' && query == null && !drag && !picked && (
          <Tooltip text="Add task">
            <Pressable
              className="as-fab"
              aria-label="Add task"
              onClick={() => setAdding(true)}
              onContextMenu={(e) => {
                e.preventDefault();
                setAdding(Date.now());
              }}
            >
              <Icon name="add" />
            </Pressable>
          </Tooltip>
        )}
      </div>
      {list === 'tasks' && <SpotBack scroller={scroller} />}

      {drag && (
        <div className="as-ghost" style={cssVars({ '--x': `${drag.x}px`, '--y': `${drag.y}px` })}>
          {drag.title || UNTITLED}
        </div>
      )}
      {picked ? (
        <BulkBar count={picked.size} enabled={chosen.length > 0} bulk={bulk} cancel={() => setPicked(null)} />
      ) : (
        <Composer items={snap.items} next={s.next} filter={filter} />
      )}
      {adding !== false && (
        <AddSheet
          filter={filter}
          voice={typeof adding === 'number' ? adding : undefined}
          onClose={() => setAdding(false)}
        />
      )}
      {drawerSheet}
    </div>
  );
}
