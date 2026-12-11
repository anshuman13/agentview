import { appendTo, ATTENTION_LABEL, ROW_WINDOW, type LiveChat, type ServerMessage } from '../../../../shared/protocol';
import { notify } from '../runtime/notify';
import { isMuted } from '../runtime/mute';
import { initPage, isBeforePage, trimHeld } from '../runtime/pageEvents';
import { EMPTY_SESSION, codeDirOf, embedded, getState, notice, set, setFindings, setUi, storedFollow } from './core';
import { followChange } from './followLogic';
import { bundled } from '../api';
import { toast } from '../../ui';
import { readText, saveText } from '../../ui/util';
import { editorsDirty } from '../../workspace/editor/buffers';
import { bootAction } from './bootLogic';
import { markSeen } from './seen';
import { flushOutbox, send } from './send';
import { cache, cacheShown, RESUME_PAGE, view } from './view';
import { backgroundNotices } from '../../../../shared/chat/notices';
import { rememberModels } from '../newChat';

const focus = (id: string) => () => send({ type: 'view', id });

function notifyBackground(chats: LiveChat[]) {
  if (embedded) return;
  for (const { id, notice: n } of backgroundNotices(getState().live, chats, isMuted))
    notify(n.title, n.sub ? `${n.sub}\n${n.body}` : n.body, focus(id));
}

function markViewedDone(chats: LiveChat[]) {
  const { live, session } = getState();
  for (const c of chats)
    if (c.id === session.id && live.find((x) => x.id === c.id)?.running && !c.running) markSeen(c.sessionId);
}

// Structural compare for JSON values; about 5x faster than comparing two JSON.stringify results.
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => equal((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

// The first attention list after load is not news; later ones notify per new item.
let attentionSeen = false;

const PROTOCOL_RELOAD = 'agentview.protocolReload';
const SKEW_PAGE =
  'This page is from another AgentView version than this Mac. Reload once the Mac has finished updating.';
const SKEW_APP = 'This app and this Mac run different AgentView versions. Rebuild the app or update the Mac.';

const protocolDiffers = (server: string | undefined) =>
  Boolean(server) && !import.meta.env.DEV && typeof __PROTOCOL__ === 'string' && server !== __PROTOCOL__;

function reloadPage() {
  if (view.page) saveText(RESUME_PAGE, view.page, true);
  location.reload();
}

function onInit(m: Extract<ServerMessage, { type: 'init' }>) {
  // A new server boot means new code on the dev server too; reload so the client matches it.
  const action = bootAction({
    changed: Boolean(m.boot && view.boot && m.boot !== view.boot),
    bundled,
    dirty: editorsDirty(),
  });
  if (action === 'reload') return reloadPage();
  if (action === 'notice')
    toast('AgentView restarted. Save your edits, then reload to update.', {
      action: { label: 'Reload', run: reloadPage },
      ms: 60_000,
    });
  // A server built from another protocol.ts can send state this code misreads. A page reloads once to get the server's build;
  // the desktop app bundles its UI, so there, and when the reload did not help, the chat and the crash screen say so.
  const differs = protocolDiffers(m.protocol);
  // It reloads only when it could note the reload, so a storage that throws never reloads in a loop.
  if (
    differs &&
    !bundled &&
    !embedded &&
    readText(PROTOCOL_RELOAD, true) === null &&
    saveText(PROTOCOL_RELOAD, m.protocol ?? '', true)
  )
    return location.reload();
  view.skew = differs ? (bundled ? SKEW_APP : SKEW_PAGE) : '';
  if (m.boot) view.boot = m.boot;
  // A chat opened another way (a saved chat, a new one) still leaves the one before it cached.
  if (view.shownId !== m.state.session.id) cacheShown();
  set((s) => {
    const same = s.session.id === m.state.session.id;
    const shown = view.shownId === m.state.session.id;
    const old = new Map(s.events.map((e) => [e.id, e]));
    const page = initPage(s.events, s.earlier ?? 0, same, m.state.events, m.state.earlier);
    const events = page.events.map((e) => {
      const o = shown ? old.get(e.id) : undefined;
      return o && equal(o, e) ? o : e;
    });
    const keep = shown && events.length === s.events.length && events.every((e, i) => e === s.events[i]);
    const moved = Boolean(s.session.cwd) && s.session.cwd !== m.state.session.cwd;
    // Open files are paths in the code folder, so they close when it changes.
    const away = Boolean(s.session.cwd) && codeDirOf(s) !== (m.state.session.workDir || m.state.session.cwd);
    return {
      ...m.state,
      session: { ...EMPTY_SESSION, ...m.state.session },
      earlier: page.earlier,
      events: keep ? s.events : events,
      findings: moved ? {} : s.findings,
      ui: { ...s.ui, restarting: false, ...(away && { openFile: null, openLine: null, openFrom: null }) },
    };
  });
  view.shownId = m.state.session.id;
  view.settled = true;
  if (view.skew) notice(view.skew);
}

function onEvent(m: Extract<ServerMessage, { type: 'event' }>) {
  // Before the shown chat's init, events carry no chat id and may belong to the chat just left.
  if (!view.settled) return;
  set((s) => {
    const cur = s.events;
    let i = cur.length - 1;
    while (i >= 0 && cur[i].id !== m.event.id) i--;
    if (i < 0) {
      if (isBeforePage(cur, s.earlier ?? 0, m.event)) return {};
      const next = [...cur, m.event];
      return view.atLatest ? trimHeld(next, s.earlier ?? 0, 4 * ROW_WINDOW, 2 * ROW_WINDOW) : { events: next };
    }
    const events = cur.slice();
    events[i] = m.event;
    return { events };
  });
}

function onAppend(m: Extract<ServerMessage, { type: 'append' }>) {
  const cur = getState().events;
  let i = cur.length - 1;
  while (i >= 0 && cur[i].id !== m.id) i--;
  const ev = i < 0 ? null : appendTo(cur[i], m.offset, m.text);
  if (!ev) return;
  const events = cur.slice();
  events[i] = ev;
  set({ events });
}

function onPending(m: Extract<ServerMessage, { type: 'pending' }>) {
  if (!getState().pending.some((p) => p.id === m.request.id) && document.visibilityState !== 'visible')
    navigator.vibrate?.(200);
  set((s) => ({ pending: [...s.pending.filter((p) => p.id !== m.request.id), m.request] }));
}

function onFileChanged(m: Extract<ServerMessage, { type: 'file_changed' }>) {
  set((s) => ({
    recentFiles: [m.path, ...s.recentFiles.filter((f) => f !== m.path)].slice(0, 30),
    ui: followChange(s.ui, m.source, m.path),
  }));
}

// The chat asked to show a file; it stops following for the rest of the turn so its next edits do not move away from it.
function onOpenFile(m: Extract<ServerMessage, { type: 'open_file' }>) {
  setUi({ openFile: m.path, openLine: m.line ?? null, openFrom: null, follow: false });
}

// A new turn picks up following again after the user (or the chat) opened a file by hand, and may take the editor once.
function onSession(m: Extract<ServerMessage, { type: 'session' }>) {
  set((s) => {
    const starts = m.session.running === true && !s.session.running;
    const session = { ...s.session, ...m.session };
    // The agent moved to another worktree: files open from the old one close.
    const away = codeDirOf({ ...s, session }) !== codeDirOf(s);
    if (!starts && !away) return { session };
    return {
      session,
      ui: {
        ...s.ui,
        ...(starts && { follow: storedFollow(), followed: null, changed: [] }),
        ...(away && { openFile: null, openLine: null, openFrom: null }),
      },
    };
  });
  keepModels();
}

function onLive(m: Extract<ServerMessage, { type: 'live' }>) {
  notifyBackground(m.chats);
  markViewedDone(m.chats);
  for (const id of cache.keys()) if (!m.chats.some((c) => c.id === id)) cache.delete(id);
  set({ live: m.chats });
  if (getState().outbox.length > 0) void flushOutbox();
}

function onAttention(m: Extract<ServerMessage, { type: 'attention' }>) {
  const known = getState().attention;
  for (const it of m.items) {
    if (attentionSeen && !known.some((x) => x.id === it.id))
      notify(`${ATTENTION_LABEL[it.kind]} in ${it.repo}`, `${it.number ? `#${it.number} ` : ''}${it.title}`, () =>
        it.chatId ? send({ type: 'view', id: it.chatId }) : window.open(it.url, '_blank'),
      );
  }
  attentionSeen = true;
  set({ attention: m.items });
}

// Model lists are kept per provider for the new chat sheet, which opens before any chat of that provider is on screen.
function keepModels() {
  const { session } = getState();
  rememberModels(session.provider, session.models);
}

export function handle(m: ServerMessage) {
  switch (m.type) {
    case 'init':
      onInit(m);
      return keepModels();
    case 'findings':
      return setFindings(m.review);
    case 'error':
      return notice(m.text);
    case 'restarting':
      return setUi({ restarting: true, restartWaits: m.waitingOn });
    case 'restart_cancelled':
      setUi({ restarting: false, restartWaits: undefined });
      return notice(m.text);
    case 'event':
      return onEvent(m);
    case 'append':
      return onAppend(m);
    case 'status':
      return set({ status: m.text });
    case 'pending':
      return onPending(m);
    case 'resolved':
      return set((s) => ({ pending: s.pending.filter((p) => p.id !== m.id) }));
    case 'file_changed':
      return onFileChanged(m);
    case 'open_file':
      return onOpenFile(m);
    case 'session':
      return onSession(m);
    case 'live':
      return onLive(m);
    case 'runs':
      return set({ runs: m.runs });
    case 'attention':
      return onAttention(m);
  }
}
