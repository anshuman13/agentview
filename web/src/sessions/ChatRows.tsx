import { useEffect, useState, type ReactNode } from 'react';
import { embedded, markUnread, notice, rootOf, send, useStore } from '../app/store';
import { tauriInvoke } from '../app/runtime/tauri';
import { Icon } from '../ui/Icon';
import { type ConfirmRequest, ListRow, MenuItem, MenuSeparator, QuickPick, StateIcon, toast, Tooltip } from '../ui';
import type { ChatRun, LiveChat, SavedSession } from '../../../shared/protocol';
import { providerMark, shortModel } from '../../../shared/workspace/providers';
import { RenameInput } from './RenameInput';
import {
  archiveChat,
  buildsState,
  ownIds,
  CHAT_MENU_KEYS,
  chatMenuItems,
  nestChat,
  sectionChat,
  savedChats,
  chatLine,
  chatBranch,
  chatState,
  closeChat,
  openChatWindow,
  renameChat,
  repoName,
  removeRequest,
  restoreChat,
  rootLookup,
  rowsById,
  type ChatSession,
  type ChatState,
  type Folder,
} from './pickers/folders';
import { askLine } from './runs/runLogic';
import { copyText } from '../hub/view';
import { CardPick } from '../app/boardChats';
import { isMuted, setMuted } from '../app/runtime/mute';
import { draftKey, draftLine, readDraft } from '../chat/composer/composerLogic';
import { clock } from '../../../shared/util';
import { rowAge } from '../../../shared/chat/sessionRow';
import { useChatRun } from './runs/useChatRun';
import { BuildRows, useChatBuilds, type ChatBuilds } from './runs/BuildRows';
import { AskHover } from './AskHover';
import { nestTargets } from '../../../shared/workspace/nest';
import { sectionChoices } from '../../../shared/chat/sections';

type SetChats = (f: (l: SavedSession[]) => SavedSession[]) => void;
type Pin = (on: boolean) => Promise<boolean>;
export type Actions = {
  rename: (id: string, title: string) => void;
  archive: (s: SavedSession) => void;
  deleteBuild: (id: string, title: string, done: () => void) => void;
};

// The toast after a chat moved to the bin; Undo puts it back with its pin, nesting and section, which the bin keeps.
export const binnedToast = (text: string, id: string, back: () => void) =>
  toast(text, {
    undo: async () => {
      if (!(await restoreChat(id))) return notice('Could not restore the chat. It is still in the bin.');
      back();
    },
  });

export const chatActions = (setChats: SetChats, ask: (r: ConfirmRequest) => void): Actions => {
  const archived = (s: SavedSession) => () => {
    const builds = new Set((s as ChatSession).buildMembers);
    setChats((l) =>
      l.filter((x) => x.sessionId !== s.sessionId && x.parentId !== s.sessionId && !builds.has(x.sessionId)),
    );
    binnedToast('Archived', s.sessionId, () => setChats((l) => [s, ...l]));
  };
  return {
    rename: (id, title) => void renameChat(id, title),
    archive: (s) => ask(archiveChat(s, archived(s), notice)),
    deleteBuild: (id, title, done) =>
      ask({
        title: 'Delete this build?',
        detail: title,
        warning: 'You can restore it from the bin for 7 days.',
        action: 'Delete',
        run: removeRequest(
          id,
          '&archive&only',
          () => {
            done();
            binnedToast('Build moved to the bin', id, done);
          },
          notice,
        ),
      }),
  };
};

type ChatRowProps = {
  sessionId?: string;
  title: string;
  cwd: string;
  lastModified: number;
  live?: LiveChat;
  opening?: boolean;
  details: string;
  state: ChatState | null;
  builds: ChatBuilds;
  open: boolean;
  onTwistie: () => void;
  selected?: boolean;
  pinned?: boolean;
  actions: Actions;
  onOpen: () => void;
  onPin?: Pin;
  onBeside?: () => void;
  onClose?: () => void;
  nestedIn?: string;
  section?: string;
};

// Nest under: the other chats as a searchable list, folder on the right.
function NestPick({ id, onClose }: { id: string; onClose: () => void }) {
  const items = nestTargets(
    savedChats().filter((c) => !c.parentId),
    id,
  ).map((c) => ({ value: c.sessionId, label: c.title || 'Untitled', detail: c.cwd.split('/').pop() }));
  return (
    <QuickPick
      title="Nest under"
      items={items}
      onPick={(parent) => {
        void nestChat(id, parent);
        onClose();
      }}
      onClose={onClose}
    />
  );
}

// Move to section: the other sections with counts, and New section from the typed name.
function SectionPick({ id, onClose }: { id: string; onClose: () => void }) {
  const chats = savedChats();
  const current = chats.find((c) => c.sessionId === id)?.section;
  const items = sectionChoices(chats, current, '').list.map((s) => ({
    value: s.name,
    label: s.name,
    detail: String(s.count),
  }));
  const extra = (q: string) => {
    const n = sectionChoices(chats, current, q).fresh;
    return n ? [{ value: n, label: `New section "${n}"` }] : [];
  };
  return (
    <QuickPick
      title="Move to section"
      note={items.length ? undefined : 'Type a name for a new section'}
      items={items}
      extra={extra}
      onPick={(name) => {
        void sectionChat(id, name);
        onClose();
      }}
      onClose={onClose}
    />
  );
}

// The chats nested under a row, indented below it; a tap opens one.
export function NestedRows({ chats }: { chats?: ChatSession[] }) {
  if (!chats?.length) return null;
  return (
    <>
      {chats.map((c) => (
        <ListRow
          key={c.sessionId}
          size="nav"
          indent={2}
          className="chat-row chat-build"
          data-chat-row
          icon="indent"
          label={c.title || 'Untitled'}
          trailing={<RowAge t={c.lastModified} />}
          onClick={() => send({ type: 'open_session', sessionId: c.sessionId })}
          menu={
            <MenuItem icon="debug-step-out" onClick={() => void nestChat(c.sessionId, '')}>
              Un-nest
            </MenuItem>
          }
        />
      ))}
    </>
  );
}

// The age at the end of a Sessions row in the muted mono style: "now", "49m", "3h".
export const RowAge = ({ t }: { t: number }) => <span className="row-age">{rowAge(t, Date.now())}</span>;

function RunTag({ run }: { run: ChatRun }) {
  const paused = run.state === 'paused';
  const label = paused ? 'Paused' : run.nextAt ? `Next round at ${clock(run.nextAt)}` : 'Running';
  return (
    <Tooltip text={label}>
      <span className={`chat-run ${paused ? 'warn' : ''}`} role="img" aria-label={label}>
        <Icon name={paused ? 'debug-pause' : 'sync'} small />
        {!paused && run.nextAt && clock(run.nextAt)}
      </span>
    </Tooltip>
  );
}

function ChatRow({
  sessionId,
  title,
  cwd,
  lastModified,
  live,
  opening,
  details,
  state,
  builds,
  open,
  onTwistie,
  selected,
  pinned,
  actions,
  onOpen,
  onPin,
  onBeside,
  onClose,
  nestedIn,
  section,
}: ChatRowProps) {
  const [renaming, setRenaming] = useState(false);
  const [pick, setPick] = useState<'nest' | 'section' | 'card' | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [muted, setMute] = useState(() => isMuted(sessionId));
  const run = useChatRun(live?.id);
  const shown = run?.needsYou ? 'needs' : state;
  const unread = shown === 'done' || shown === 'needs';
  useEffect(() => {
    if (!retrying) return;
    if (state !== 'failed') return setRetrying(false);
    const t = setTimeout(() => setRetrying(false), 3000);
    return () => clearTimeout(t);
  }, [retrying, state]);
  // j and k step like the arrow keys (RowList handles those).
  const rowKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target !== e.currentTarget) return;
    const step = e.key === 'j' ? 1 : e.key === 'k' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const rows = [...document.querySelectorAll<HTMLElement>('.chats [data-chat-row]')];
    rows[rows.indexOf(e.currentTarget) + step]?.focus();
  };
  if (renaming) {
    const save = (t: string) => {
      setRenaming(false);
      actions.rename(sessionId!, t);
    };
    return (
      <ListRow
        size="nav"
        className="chat-row"
        icon={<StateIcon state={shown} />}
        label={<RenameInput value={title} onSave={save} onCancel={() => setRenaming(false)} />}
      />
    );
  }
  const retry = () => {
    setRetrying(true);
    send({ type: 'view', id: live!.id });
    send({ type: 'retry' }, live!.id);
  };
  const resume = () => {
    send({ type: 'view', id: live!.id });
    send({ type: 'steer', text: 'continue' }, live!.id);
  };
  const saved: SavedSession = { sessionId: sessionId!, title, cwd, gitBranch: null, lastModified };
  const row = (
    <ListRow
      size="nav"
      className={`chat-row ${unread ? 'unread' : ''}`}
      data-chat-row
      onKeyDown={rowKey}
      label={opening ? `Opening… ${title}` : title}
      tip={details ? `${title}\n${details}` : title}
      tipAlways={!!details}
      selected={selected}
      expanded={builds.builds.length ? open : null}
      onTwistie={onTwistie}
      icon={<StateIcon state={shown} />}
      trailing={
        <>
          {builds.state ? (
            <StateIcon state={builds.state} />
          ) : run && !run.needsYou ? (
            <RunTag run={run} />
          ) : muted ? (
            <Tooltip text="Muted">
              <span className="chat-muted">
                <Icon name="bell-slash" small />
              </span>
            </Tooltip>
          ) : null}
          <RowAge t={lastModified} />
        </>
      }
      onClick={onOpen}
      onDoubleClick={
        sessionId
          ? (e) => {
              if ((e.target as HTMLElement).closest('.lr-label')) setRenaming(true);
            }
          : undefined
      }
      menu={chatMenuItems({
        failed: state === 'failed' && !!live,
        stalled: !!live?.stalled,
        canPin: !!sessionId && !!onPin,
        beside: !!onBeside,
        ownWindow: !!live && !embedded && !tauriInvoke(),
        closable: !!onClose,
        unread: !!sessionId && !shown && !selected,
        nested: !!nestedIn,
        inSection: !!section,
      }).map((key) => {
        switch (key) {
          case 'resume':
            return (
              <MenuItem key={key} icon="play" onClick={resume}>
                Resume
              </MenuItem>
            );
          case 'retry':
            return (
              <MenuItem key={key} icon="refresh" disabled={retrying} onClick={retry}>
                Retry
              </MenuItem>
            );
          case 'pin':
            return (
              <MenuItem
                key={key}
                shortcut={CHAT_MENU_KEYS[key]}
                icon={pinned ? 'pinned' : 'pin'}
                onClick={() => void onPin!(!pinned)}
              >
                {pinned ? 'Unpin' : 'Pin'}
              </MenuItem>
            );
          case 'unread':
            return (
              <MenuItem key={key} shortcut={CHAT_MENU_KEYS[key]} icon="mail" onClick={() => markUnread(sessionId!)}>
                Mark as unread
              </MenuItem>
            );
          case 'mute':
            return (
              <MenuItem
                key={key}
                icon={muted ? 'bell' : 'bell-slash'}
                onClick={() => {
                  setMuted(sessionId!, !muted);
                  setMute(!muted);
                }}
              >
                {muted ? 'Unmute' : 'Mute'}
              </MenuItem>
            );
          case 'link':
            return (
              <MenuItem
                key={key}
                icon="link"
                onClick={() => copyText(`${location.origin}/?session=${sessionId}`, 'Link copied')}
              >
                Copy link
              </MenuItem>
            );
          case 'rename':
            return (
              <MenuItem
                key={key}
                shortcut={CHAT_MENU_KEYS[key]}
                icon="edit"
                disabled={!sessionId}
                onClick={() => setRenaming(true)}
              >
                Rename
              </MenuItem>
            );
          case 'nest':
            return (
              <MenuItem key={key} icon="indent" onClick={() => setPick('nest')}>
                Nest under…
              </MenuItem>
            );
          case 'unnest':
            return (
              <MenuItem key={key} icon="debug-step-out" onClick={() => void nestChat(sessionId!, '')}>
                Un-nest
              </MenuItem>
            );
          case 'section':
            return (
              <MenuItem key={key} icon="list-tree" onClick={() => setPick('section')}>
                Move to section…
              </MenuItem>
            );
          case 'unsection':
            return (
              <MenuItem key={key} icon="close" onClick={() => void sectionChat(sessionId!, '')}>
                Remove from section
              </MenuItem>
            );
          case 'card':
            return (
              <MenuItem key={key} icon="project" onClick={() => setPick('card')}>
                Add to card…
              </MenuItem>
            );
          case 'beside':
            return (
              <MenuItem key={key} icon="split-horizontal" onClick={onBeside!}>
                Open beside
              </MenuItem>
            );
          case 'window':
            return (
              <MenuItem key={key} icon="multiple-windows" onClick={() => openChatWindow(live!.id)}>
                Open in new window
              </MenuItem>
            );
          case 'close':
            return (
              <MenuItem key={key} icon="close" onClick={onClose!}>
                Close chat
              </MenuItem>
            );
          case 'separator':
            return <MenuSeparator key={key} />;
          case 'archive':
            return (
              <MenuItem
                key={key}
                shortcut={CHAT_MENU_KEYS[key]}
                icon="archive"
                danger
                disabled={!sessionId}
                onClick={() => actions.archive(saved)}
              >
                Archive
              </MenuItem>
            );
        }
      })}
    />
  );
  const close = () => setPick(null);
  const picked = !sessionId ? null : pick === 'nest' ? (
    <NestPick id={sessionId} onClose={close} />
  ) : pick === 'section' ? (
    <SectionPick id={sessionId} onClose={close} />
  ) : pick === 'card' ? (
    <CardPick session={sessionId} cwd={cwd} onClose={close} />
  ) : null;
  return (
    <>
      {row}
      {picked}
    </>
  );
}

export const metaLine = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ');

const draftTip = (draft: string) => (draft ? `Draft: ${draft}` : undefined);

// The chat row and, once its twistie is open, the builds it started; nested chats always show below it. The open chat
// and its children sit in one card.
function Folded({
  row,
  builds,
  actions,
  nested,
  card,
}: {
  row: (open: boolean, onTwistie: () => void) => ReactNode;
  builds: ChatBuilds;
  actions: Actions;
  nested?: ChatSession[];
  card?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rows = (
    <>
      {row(open, () => setOpen(!open))}
      {open && <BuildRows {...builds} onDelete={actions.deleteBuild} />}
      <NestedRows chats={nested} />
    </>
  );
  return card ? <div className="chat-card">{rows}</div> : rows;
}

export function SavedRow({
  s,
  repo,
  branch,
  opening,
  pinned,
  actions,
  onOpen,
  onPin,
  nested,
}: {
  s: ChatSession;
  repo?: string;
  branch?: string;
  opening: boolean;
  pinned: boolean;
  actions: Actions;
  onOpen: () => void;
  onPin: Pin;
  nested?: ChatSession[];
}) {
  const seen = useStore((x) => x.seen);
  const live = useStore((x) => buildsState(x.live, s.buildMembers, ownIds(s)));
  const builds = useChatBuilds(s.sessionId, s.buildMembers, live);
  const details = [
    metaLine(repo, chatBranch(s.gitBranch, branch), s.subs, providerMark(s.provider)),
    s.summary,
    draftTip(draftLine(readDraft(s.sessionId))),
  ];
  return (
    <Folded
      builds={builds}
      actions={actions}
      nested={nested}
      row={(open, onTwistie) => (
        <ChatRow
          sessionId={s.sessionId}
          title={s.title}
          cwd={s.cwd}
          lastModified={s.lastModified}
          opening={opening}
          details={details.filter(Boolean).join('\n')}
          state={chatState({ saved: s, builds: live }, seen)}
          builds={builds}
          open={open}
          onTwistie={onTwistie}
          pinned={pinned}
          actions={actions}
          onOpen={onOpen}
          onPin={onPin}
          nestedIn={s.nestedIn}
          section={s.section}
        />
      )}
    />
  );
}

export function WaitingRows({
  rows,
  chats,
  folders,
  viewing,
  ask,
  pins,
  setPin,
  setChats,
}: {
  rows: LiveChat[];
  chats: ChatSession[];
  folders: Folder[];
  viewing: string;
  ask: (r: ConfirmRequest) => void;
  pins: string[];
  setPin: (id: string, on: boolean) => Promise<boolean>;
  setChats: SetChats;
}) {
  const actions = chatActions(setChats, ask);
  const root = rootLookup(chats);
  const byId = rowsById(chats);
  return (
    <>
      {rows.map((c) => (
        <LiveRow
          key={c.id}
          c={c}
          saved={c.sessionId ? byId.get(c.sessionId) : undefined}
          repo={repoName(folders, c.cwd)}
          selected={c.id === viewing}
          actions={actions}
          ask={ask}
          pinned={pins.some((p) => root(p) === root(c.sessionId))}
          onPin={(on) => setPin(root(c.sessionId)!, on)}
        />
      ))}
    </>
  );
}

export function LiveRow({
  c,
  saved,
  repo,
  branch,
  selected,
  pinned,
  actions,
  ask,
  onPin,
  onBeside,
  nested,
}: {
  c: LiveChat;
  saved?: ChatSession;
  repo?: string;
  branch?: string;
  selected: boolean;
  pinned?: boolean;
  actions: Actions;
  ask: (r: ConfirmRequest) => void;
  onPin?: Pin;
  onBeside?: () => void;
  nested?: ChatSession[];
}) {
  const events = useStore((s) => (s.session.id === c.id ? s.events : null));
  const seen = useStore((s) => s.seen);
  const live = useStore((s) => buildsState(s.live, saved?.buildMembers, saved ? ownIds(saved) : []));
  const sessionId = saved?.sessionId ?? rootOf(c.sessionId) ?? undefined;
  const builds = useChatBuilds(saved?.sessionId, saved?.buildMembers, live);
  const line = chatLine(c, events);
  const when = c.pending
    ? c.ask
    : c.stalled
      ? 'No activity for 10 min'
      : c.running
        ? line.text || 'Working'
        : askLine(c.run);
  // The model, status sentence and draft live in the tooltip; the row shows only the age.
  const details = [
    metaLine(
      repo,
      chatBranch(saved?.gitBranch, branch),
      saved?.subs,
      c.model && shortModel(c.model),
      providerMark(c.provider),
      c.todos && `${c.todos.done}/${c.todos.total}`,
    ),
    when,
    selected ? undefined : draftTip(draftLine(readDraft(draftKey(c.id, c.sessionId), c.id))),
  ];
  const row = (open: boolean, onTwistie: () => void) => (
    <ChatRow
      sessionId={sessionId}
      title={c.title}
      cwd={c.cwd}
      lastModified={Math.max(c.lastActive, saved?.lastModified ?? 0)}
      live={c}
      details={details.filter(Boolean).join('\n')}
      state={chatState({ live: c, saved, builds: live }, seen)}
      builds={builds}
      open={open}
      onTwistie={onTwistie}
      selected={selected}
      pinned={pinned}
      actions={actions}
      onOpen={() => {
        if (!selected) send({ type: 'view', id: c.id });
      }}
      onPin={onPin}
      onBeside={onBeside}
      onClose={() => closeChat(c, ask)}
      nestedIn={saved?.nestedIn}
      section={saved?.section}
    />
  );
  return (
    <Folded
      builds={builds}
      actions={actions}
      nested={nested}
      card={selected}
      row={(open, onTwistie) => (selected ? row(open, onTwistie) : <AskHover c={c}>{row(open, onTwistie)}</AskHover>)}
    />
  );
}
