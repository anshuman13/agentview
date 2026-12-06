import { useEffect, useMemo, useRef, useState } from 'react';
import { embedded, markSeen, markUnread, notice, send, setUi, useStore } from '../app/store';
import {
  Confirm,
  type ConfirmRequest,
  IconButton,
  EmptyState,
  PageHeader,
  Pane,
  RowList,
  SectionHeader,
  toast,
} from '../ui';
import type { LiveChat } from '../../../shared/protocol';
import { command, plural, save, stored } from '../ui/util';
import { Bin } from './Bin';
import { chatOrder, nextUnread, stepChat } from './chatNav';
import {
  byUrgency,
  findHere,
  flip,
  groupByRepo,
  rootLookup,
  rowsById,
  holdOrder,
  newChatGroups,
  orderGroups,
  waitingChats,
  repoName,
  usePins,
  useWorkspace,
  type ChatSession,
  type Folder,
  type HeldOrder,
  type RepoGroup,
} from './pickers/folders';
import { FilterInput } from './FilterInput';
import { LiveRow, SavedRow, chatActions } from './ChatRows';
import { MessageHits, RepoGroupView, useMessageSearch, type ChatHit } from './OpenChatsParts';
import { listedDone, pinnedRows as pinnedRowsOf, sectionRows as sectionRowsOf, unreadOrder } from './openChatsLogic';
import { nestedRows, withoutNested } from '../../../shared/workspace/nest';
import { sectionGroups } from '../../../shared/chat/sections';
import { NeedsYou } from './NeedsYou';
import { NewChatSheet } from './pickers/NewChatSheet';
import { groupIdle } from '../../../shared/chat/sessionRow';
import { requestFind, takeFind } from '../chat/transcript/FindBar';
import { MAC, ariaKeys } from '../app/shell/workbench/keys';

const KEY = 'agentview.chats.collapsed';
const PEEK_MS = 8000;

const visible = (q: string) => document.querySelector<HTMLElement>(q)?.offsetParent != null;

function focusFirstRow(e: KeyboardEvent) {
  const at = document.activeElement;
  if ((at && at !== document.body) || visible('.tasks') || visible('[data-reply-row]')) return;
  const first = document.querySelector<HTMLElement>('.chats [data-chat-row]');
  if (!first) return;
  e.preventDefault();
  first.focus();
}

type Nav = { order: string[]; viewing: string; unread: string[] };

function chatKeys(e: KeyboardEvent, { order, viewing, unread }: Nav): [boolean, () => void][] {
  const cmd = MAC ? e.metaKey : e.ctrlKey;
  const bracket = e.code === 'BracketRight' || e.code === 'BracketLeft';
  const arrow = e.key === 'ArrowDown' || e.key === 'ArrowUp';
  const bare = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
  return [
    [
      e.shiftKey && bracket && cmd && !e.altKey,
      () => {
        e.preventDefault();
        const id = stepChat(order, viewing, e.code === 'BracketRight' ? 1 : -1);
        if (id) send({ type: 'view', id });
      },
    ],
    // Slack's ⌥⇧↓ / ⌥⇧↑: the next or previous open chat that is Done or Needs you.
    [
      e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && arrow,
      () => {
        e.preventDefault();
        const id = nextUnread(unread, viewing, e.key === 'ArrowDown' ? 1 : -1);
        if (id) send({ type: 'view', id });
        else notice('No unread chats');
      },
    ],
    [bare && (e.key === 'j' || e.key === 'k'), () => focusFirstRow(e)],
  ];
}

function useChatKeys(order: string[], viewing: string, unread: string[]) {
  const nav = useRef({ order, viewing, unread });
  nav.current = { order, viewing, unread };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const run = chatKeys(e, nav.current).find(([hit]) => hit)?.[1];
      if (run) run();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}

function usePeekedGroups(live: LiveChat[], folders: Folder[], collapsed: Record<string, boolean>) {
  const [peeking, setPeeking] = useState<ReadonlySet<string>>(new Set());
  const peekTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const liveIds = useRef<Set<string> | null>(null);
  const unpeek = (key: string) => {
    clearTimeout(peekTimers.current.get(key));
    peekTimers.current.delete(key);
    setPeeking((p) => new Set([...p].filter((k) => k !== key)));
  };
  useEffect(() => {
    const fresh = newChatGroups(
      liveIds.current,
      live.map((c) => [c.id, findHere(folders, c.cwd).folder?.cwd ?? c.cwd]),
    );
    if (live.length) liveIds.current = new Set(live.map((c) => c.id));
    for (const key of fresh.filter((k) => collapsed[k])) {
      clearTimeout(peekTimers.current.get(key));
      peekTimers.current.set(
        key,
        setTimeout(() => unpeek(key), PEEK_MS),
      );
      setPeeking((p) => new Set(p).add(key));
    }
  }, [live]);
  useEffect(() => () => peekTimers.current.forEach(clearTimeout), []);
  return { peeking, unpeek };
}

// Counts the times the tab becomes visible after being hidden.
function useShownCount() {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let hidden = document.hidden;
    const onChange = () => {
      if (document.hidden) hidden = true;
      else if (hidden) {
        hidden = false;
        setShown((n) => n + 1);
      }
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  return shown;
}

export function OpenChats() {
  const current = useStore((s) => s.session.sessionId);
  const cwd = useStore((s) => s.session.cwd);
  const live = useStore((s) => s.live);
  const { folders, chats: all, setChats } = useWorkspace(current + cwd);
  const under = useMemo(() => nestedRows(all), [all]);
  const chats = useMemo(() => withoutNested(all, under), [all, under]);
  const savedById = useMemo(() => rowsById(chats), [chats]);
  const root = useMemo(() => rootLookup(chats), [chats]);
  const [filter, setFilter] = useState('');
  const hits = useMessageSearch(filter);
  const viewing = useStore((s) => s.session.id);
  const [collapsed, setCollapsed] = useState(() => stored<Record<string, boolean>>(KEY, {}));
  const [full, setFull] = useState<Set<string>>(new Set());
  const [opening, setOpening] = useState<string | null>(null);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const [newIn, setNewIn] = useState<{ repo?: string } | null>(null);
  const actions = chatActions(setChats, setAsk);
  const { pins, setPin } = usePins();
  const pinned = useMemo(() => new Set(pins.map(root)), [pins, root]);
  const sections = useMemo(() => sectionGroups(chats.filter((c) => !pinned.has(c.sessionId))), [chats, pinned]);
  // Rows shown above the folder groups (pinned and sectioned) stay out of them.
  const pinSet = useMemo(
    () => new Set([...pinned, ...sections.flatMap((g) => g.chats.map((c) => c.sessionId))]),
    [pinned, sections],
  );
  const allGroups = useMemo(() => groupByRepo(live, chats, folders, '', pinSet), [live, chats, folders, pinSet]);
  const shown = useShownCount();
  const snapshot = useRef<HeldOrder | null>(null);
  snapshot.current = holdOrder(snapshot.current, allGroups, chats.length > 0, shown);
  const held = snapshot.current;
  const groups = useMemo(
    () => orderGroups(groupByRepo(live, chats, folders, filter, pinSet, held.chats), held.groups),
    [live, chats, folders, filter, pinSet, held],
  );
  const pinnedRows = useMemo(
    () => pinnedRowsOf(pinned, { live, chats, folders, filter, root }),
    [live, chats, folders, filter, pinned, root],
  );
  const sectionRows = useMemo(
    () => sectionRowsOf(sections, { live, chats, folders, filter, root }),
    [sections, live, chats, folders, filter, root],
  );
  const waiting = live.filter((c) => c.pending).sort(byUrgency);
  const shownWaiting = useMemo(() => waitingChats(live, chats, folders, filter), [live, chats, folders, filter]);
  const order = useMemo(() => {
    const top = [...pinSet].flatMap((id) => [...live].sort(byUrgency).find((c) => root(c.sessionId) === id) ?? []);
    return chatOrder(waiting, top, orderGroups(groupByRepo(live, chats, folders, '', pinSet, held.chats), held.groups));
  }, [live, chats, folders, root, pinSet, held]);
  const seen = useStore((s) => s.seen);
  const done = useMemo(
    () => listedDone(groups, pinnedRows, sectionRows, seen, savedById),
    [groups, pinnedRows, sectionRows, seen, savedById],
  );
  const markAllRead = () => {
    done.forEach(markSeen);
    toast(`Marked ${plural(done.length, 'chat')} as read`, { undo: () => done.forEach(markUnread) });
  };
  const unread = useMemo(() => unreadOrder(order, live, savedById, seen), [order, live, savedById, seen]);
  useChatKeys(order, viewing, unread);
  const { peeking, unpeek } = usePeekedGroups(live, folders, collapsed);
  const isOpen = (g: RepoGroup) =>
    Boolean(filter) || peeking.has(g.key) || !(collapsed[g.key] ?? groupIdle(g.open.length, g.last, Date.now()));
  const toggle = (g: RepoGroup) => {
    unpeek(g.key);
    const next = { ...collapsed, [g.key]: isOpen(g) };
    setCollapsed(next);
    save(KEY, next);
  };
  const row = (c: LiveChat, repo?: string) => (
    <LiveRow
      key={c.id}
      c={c}
      saved={savedById.get(c.sessionId ?? '')}
      repo={repo}
      branch={findHere(folders, c.cwd).folder?.repo?.branch}
      selected={c.id === viewing}
      actions={actions}
      ask={setAsk}
      nested={under.get(root(c.sessionId) ?? '')}
      pinned={pinned.has(root(c.sessionId) ?? '')}
      onPin={(on) => setPin(root(c.sessionId)!, on)}
      onBeside={c.id === viewing || embedded ? undefined : () => setUi({ beside: c.id })}
    />
  );

  const savedRow = (s: ChatSession, repo?: string) => (
    <SavedRow
      key={s.sessionId}
      s={s}
      repo={repo}
      branch={findHere(folders, s.cwd).folder?.repo?.branch}
      opening={opening === s.sessionId}
      pinned={pinned.has(s.sessionId)}
      onOpen={() => {
        setOpening(s.sessionId);
        send({ type: 'open_session', sessionId: s.sessionId });
      }}
      actions={actions}
      nested={under.get(s.sessionId)}
      onPin={(on) => setPin(s.sessionId, on)}
    />
  );

  // A hit in a sub-chat opens its chat (the latest session) with that sub-chat expanded at the hit.
  const openHit = (h: ChatHit) => {
    const here = h.session === root(current);
    requestFind(
      { sessionId: h.session, query: filter.trim(), at: h.at ? Date.parse(h.at) : null, ...(h.sub && { sub: h.sub }) },
      here,
    );
    if (!here) {
      setOpening(h.session);
      send({ type: 'open_session', sessionId: h.session });
    }
  };

  useEffect(() => setOpening(null), [current]);
  // A failed or lost open never changes the current chat.
  useEffect(() => {
    if (!opening) return;
    const t = setTimeout(() => {
      takeFind(opening);
      setOpening(null);
    }, 20_000);
    return () => clearTimeout(t);
  }, [opening]);

  return (
    <Pane
      className="sessions chats"
      aria-label="Sessions"
      header={<PageHeader className="sessions-head" search={<FilterInput value={filter} set={setFilter} />} />}
      footer={
        <>
          <IconButton icon="settings-gear" label="Settings" onClick={() => command('page:settings')} />
          <IconButton
            icon="question"
            label="Keyboard shortcuts"
            onClick={() => window.dispatchEvent(new Event('agentview:shortcuts'))}
          />
        </>
      }
    >
      <SectionHeader
        className="projects-head"
        label="Projects"
        meta={
          <>
            {done.length > 0 && <IconButton icon="check-all" label="Mark all read" onClick={markAllRead} />}
            <IconButton icon="add" label="New session in a repo" onClick={() => setNewIn({})} />
            <IconButton
              icon="new-folder"
              label="Start a chat in a folder"
              aria-keyshortcuts={ariaKeys('⌘O')}
              onClick={() => setUi({ repoPicker: true })}
            />
          </>
        }
      />
      <RowList label="Sessions" className="sessions-list">
        <NeedsYou n={shownWaiting.length} filter={filter}>
          {shownWaiting.map((c) => row(c, repoName(folders, c.cwd)))}
        </NeedsYou>
        {pinnedRows.length > 0 && (
          <div className="tree needs">
            <SectionHeader label="Pinned" count={pinnedRows.length} />
            {pinnedRows.map((p) => (p.c ? row(p.c, p.repo) : savedRow(p.s!, p.repo)))}
          </div>
        )}
        {sectionRows.map((g) => (
          <div key={`section:${g.name}`} className="tree needs">
            <SectionHeader label={g.name} count={g.count} />
            {g.rows.map((r) => (r.c ? row(r.c, r.repo) : savedRow(r.s, r.repo)))}
          </div>
        ))}
        <div className="tree">
          {groups.map((g) => (
            <RepoGroupView
              key={g.key}
              g={g}
              open={isOpen(g)}
              full={full.has(g.key)}
              filter={filter}
              row={row}
              savedRow={savedRow}
              onToggle={() => toggle(g)}
              onFull={() => flip(setFull, g.key)}
              onNew={() => setNewIn({ repo: g.key })}
            />
          ))}
          {!groups.length && !hits.length && (
            <EmptyState look="line" title={filter ? 'No repo or chat matches' : 'No chats yet'} />
          )}
          <MessageHits hits={hits} filter={filter} titleOf={(id) => savedById.get(id)?.title} onOpen={openHit} />
          <Bin
            folders={folders}
            filter={filter}
            ask={setAsk}
            onRestore={(b) =>
              setChats((l) => [
                { sessionId: b.sessionId, title: b.title, cwd: b.cwd, gitBranch: null, lastModified: b.lastModified },
                ...l,
              ])
            }
          />
        </div>
      </RowList>
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
      {newIn && <NewChatSheet repo={newIn.repo} onClose={() => setNewIn(null)} />}
    </Pane>
  );
}
