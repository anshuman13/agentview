import { useEffect, useMemo, useState } from 'react';
import { deleteRequest } from './sessionApi';
import { send, setUi, useStore } from '../app/store';
import { appSettings } from '../app/appSettings';
import { Icon } from '../ui/Icon';
import {
  Confirm,
  type ConfirmRequest,
  IconButton,
  EmptyState,
  PageHeader,
  Pane,
  SectionHeader,
  SegmentedControl,
} from '../ui';
import type { LiveChat, SavedSession, Worktree } from '../../../shared/protocol';
import { inside } from '../../../shared/util';
import { save, stored } from '../ui/util';
import {
  deleteChat,
  rootLookup,
  findHere,
  flip,
  groupByKind,
  invalidateWorkspace,
  repoName,
  segmentOf,
  usePins,
  useWorkspace,
  waitingChats,
  worktreeRequest,
  type Folder,
} from './pickers/folders';
import { FilterInput } from './FilterInput';
import { FolderRows } from './pickers/RepoRow';
import { filterFolders, removeTreeAsk } from './sessionsLogic';
import { binnedToast, WaitingRows } from './ChatRows';
import { NeedsYou } from './NeedsYou';
import { newChat } from '../app/newChat';
import { ariaKeys, keyText } from '../app/shell/workbench/keys';

// The waiting chats as JSON, worked out once per live list rather than on every store update.
let lastWaiting: { live: LiveChat[]; json: string } | null = null;
function waitingKey(live: LiveChat[]) {
  if (lastWaiting?.live !== live) lastWaiting = { live, json: JSON.stringify(live.filter((c) => c.pending)) };
  return lastWaiting.json;
}

export function Sessions() {
  const current = useStore((s) => s.session.sessionId);
  const cwd = useStore((s) => s.session.cwd);
  const lastSystem = useStore((s) => {
    const e = s.events[s.events.length - 1];
    return e?.kind === 'system' ? e.id : null;
  });
  const { folders, chats, setTrees, setChats } = useWorkspace(current + cwd);
  const { pins, setPin } = usePins();
  const liveKey = useStore((s) => s.live.map((c) => c.cwd).join('\n'));
  // Only the chats waiting on the user matter here, so the string keeps other live updates from re-rendering the list.
  const waitingJson = useStore((s) => waitingKey(s.live));
  const pending = useMemo<LiveChat[]>(() => JSON.parse(waitingJson), [waitingJson]);
  const [filter, setFilter] = useState('');
  const viewing = useStore((s) => s.session.id);
  const personalRoot = appSettings.use((s) => s.personalRoot);
  const [segment, setSegment] = useState(() => stored('agentview.workspace.segment', 'work'));
  const [shut, setShut] = useState<string[]>(() => stored('agentview.workspace.kinds', []));
  const [toggled, setToggled] = useState<Set<string>>(new Set());
  const [full, setFull] = useState<Set<string>>(new Set());
  const [opening, setOpening] = useState<string | null>(null);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState<{ repo: string; branch: string } | null>(null);

  useEffect(() => {
    if (lastSystem) setOpening(null);
  }, [lastSystem]);

  useEffect(() => setOpening(null), [current, cwd]);

  const here = findHere(folders, cwd).folder?.cwd;
  const waiting = useMemo(() => waitingChats(pending, chats, folders, filter), [pending, chats, folders, filter]);

  const shown = useMemo(() => filterFolders(folders, chats, filter), [folders, chats, filter]);

  const currentRow = rootLookup(chats)(current);
  const open = (id: string) => {
    if (id === currentRow) return;
    setOpening(id);
    send({ type: 'open_session', sessionId: id });
  };

  const start = (dir: string) => {
    setError(null);
    invalidateWorkspace();
    newChat({ cwd: dir });
  };

  const call = async (url: string, fallback: string) => {
    const r = await deleteRequest(url);
    if (!r?.ok) setError((await r?.json().catch(() => null))?.error ?? fallback);
    return !!r?.ok;
  };

  const remove = (s: SavedSession) =>
    setAsk(
      deleteChat(
        s,
        () => {
          setChats((l) => l.filter((x) => x.sessionId !== s.sessionId && x.parentId !== s.sessionId));
          binnedToast('Moved to the bin', s.sessionId, () => setChats((l) => [s, ...l]));
        },
        setError,
      ),
    );

  const removeTree = (w: Worktree) =>
    setAsk({
      ...removeTreeAsk(w),
      run: async () => {
        flip(setRemoving, w.id);
        if (await call(`/api/worktrees?id=${encodeURIComponent(w.id)}`, 'Could not remove the worktree'))
          setTrees((t) => t.filter((x) => x.id !== w.id));
        flip(setRemoving, w.id);
      },
    });

  const newTree = (d: Folder) =>
    setAsk(
      worktreeRequest(d, (branch, err) => {
        setError(err ?? null);
        setCreating(branch ? { repo: d.cwd, branch } : null);
      }),
    );

  const liveCwds = useMemo(() => (liveKey ? liveKey.split('\n') : []), [liveKey]);
  const counts = {
    work: shown.filter((f) => segmentOf(f) === 'work').length,
    personal: shown.filter((f) => segmentOf(f) === 'personal').length,
  };
  const groups = useMemo(
    () =>
      groupByKind(
        shown.filter((f) => segmentOf(f) === segment),
        liveCwds,
      ),
    [shown, segment, liveCwds, personalRoot],
  );
  const pick = (v: string) => {
    setSegment(v);
    save('agentview.workspace.segment', v);
  };
  const flipKind = (k: string) => {
    const next = shut.includes(k) ? shut.filter((x) => x !== k) : [...shut, k];
    setShut(next);
    save('agentview.workspace.kinds', next);
  };
  const isOpen = (d: Folder) =>
    Boolean(d.hit) || (d.cwd === here || liveCwds.some((c) => inside(c, d.cwd))) !== toggled.has(d.cwd);

  const on = (d: Folder) => ({
    toggle: () => flip(setToggled, d.cwd),
    newTree: () => newTree(d),
    start,
    removeTree: (w: Worktree) => {
      setError(null);
      removeTree(w);
    },
    open,
    remove: (c: SavedSession) => {
      setError(null);
      remove(c);
    },
    full: () => flip(setFull, d.cwd),
  });
  const folderRows = (d: Folder, active: boolean, icon: string) => (
    <FolderRows
      key={d.cwd}
      d={d}
      active={active}
      icon={icon}
      here={d.cwd === here}
      open={isOpen(d)}
      creating={creating}
      removing={removing}
      full={full.has(d.cwd)}
      filter={filter}
      currentRow={currentRow}
      opening={opening}
      on={on(d)}
    />
  );

  return (
    <Pane
      className="sessions workspace"
      header={
        <PageHeader
          title="Workspace"
          search={<FilterInput value={filter} set={setFilter} />}
          actions={
            <>
              <IconButton
                icon="folder-opened"
                label="Start a chat"
                aria-keyshortcuts={ariaKeys('⌘O')}
                onClick={() => setUi({ repoPicker: true })}
              />
              <IconButton icon="add" label={`New chat in ${repoName(folders, cwd)}`} onClick={() => start(cwd)} />
            </>
          }
        />
      }
    >
      {error && (
        <div className="hint error" onClick={() => setError(null)}>
          <Icon name="error" small /> {error}
        </div>
      )}
      <NeedsYou n={waiting.length} filter={filter}>
        <WaitingRows
          rows={waiting}
          chats={chats}
          folders={folders}
          viewing={viewing}
          ask={setAsk}
          pins={pins}
          setPin={setPin}
          setChats={setChats}
        />
      </NeedsYou>
      <SegmentedControl
        block
        className="side-switch"
        label="Account"
        value={segment as 'work' | 'personal'}
        onChange={pick}
        options={[
          { value: 'work', label: 'Work', count: counts.work },
          { value: 'personal', label: 'Personal', count: counts.personal },
        ]}
      />
      <div className="tree">
        {groups.map((g) => (
          <div key={g.kind}>
            <SectionHeader
              className="group-head"
              label={g.label}
              count={g.items.length}
              open={Boolean(filter) || !shut.includes(g.kind)}
              onToggle={() => flipKind(g.kind)}
            />
            {(filter || !shut.includes(g.kind)) && g.items.map(({ f, active }) => folderRows(f, active, g.icon))}
          </div>
        ))}
        {!groups.length && <EmptyState look="line" title={filter ? 'No repo or chat matches' : 'No repos here'} />}
      </div>
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
    </Pane>
  );
}
