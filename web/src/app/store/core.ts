import { useSyncExternalStore } from 'react';
import type {
  AttentionItem,
  ChatRun,
  LiveChat,
  RestartWait,
  ReviewFindings,
  ServerState,
} from '../../../../shared/protocol';
import { apiUrl } from '../api';
import type { OpenFrom } from '../../chat/fileLink';
import { FOLLOW_KEY } from './followLogic';
import { readText, saveText, stored } from '../../ui/util';
import { parseOutbox, type Queued } from './outboxLogic';

// A commit's file; `base` is the revision to diff against, null for a root commit.
// view: "work" diffs the commit (base) against the working file, "file" shows the file at hash without a diff.
export type OpenRev = {
  hash: string;
  path: string;
  base: string | null;
  from?: string;
  view?: 'work' | 'file';
  // Shown in place of the short sha, e.g. `stash@{0}`.
  label?: string;
  // The path whose File history Previous and Next Revision step through, kept across renames.
  log?: string;
};

type UiState = {
  connected: boolean;
  restarting?: boolean;
  restartWaits?: RestartWait[];
  openFile: string | null;
  openLine?: number | null;
  openFrom?: OpenFrom | null;
  // A file as it was in a commit, shown read-only as the diff against `base` (its path there is `from` after a rename).
  openRev?: OpenRev | null;
  follow: boolean;
  // The file this turn took the editor for, and the files it edited after that, waiting to be opened.
  followed?: string | null;
  changed?: string[];
  switcherOpen: boolean;
  repoPicker: boolean;
  beside: string | null;
  sketch: string | null;
  // A Finance deep link to open: a view, a stock page or both.
  finance?: { symbol: string | null; view: FinanceView } | null;
};

export const FINANCE_VIEWS = ['markets', 'portfolio', 'watchlist', 'personal'] as const;
export type FinanceView = (typeof FINANCE_VIEWS)[number];

// A side chat column (this app in an iframe) or a chat opened in its own window (?alone) shows one chat and nothing else.
const ALONE = 'agentview.alone';
const alone = () => {
  if (new URLSearchParams(globalThis.location?.search).has('alone')) saveText(ALONE, '1', true);
  return readText(ALONE, true) === '1';
};
export const embedded = typeof window !== 'undefined' && (window.self !== window.top || alone());
const storedBeside = () => (embedded ? null : readText('agentview.beside') || null);

// The eye toggle in the file bar, on unless turned off in this browser.
export const storedFollow = () => readText(FOLLOW_KEY) !== '0';

export const OUTBOX_KEY = 'agentview.outbox';
const storedOutbox = () => parseOutbox(stored<unknown>(OUTBOX_KEY, []));

// Another tab or an iframe of this app changed the box.
if (typeof window !== 'undefined')
  window.addEventListener?.('storage', (e) => {
    if (e.key === OUTBOX_KEY) set({ outbox: storedOutbox() });
  });

export type State = ServerState & {
  live: LiveChat[];
  runs: ChatRun[];
  attention: AttentionItem[];
  findings: Record<string, ReviewFindings>;
  seen: Record<string, number>;
  outbox: Queued[];
  ui: UiState;
};

// The server's session fills these in; a field a server of another version leaves out keeps its default here.
export const EMPTY_SESSION: State['session'] = {
  id: '',
  sessionId: null,
  model: null,
  effort: null,
  cwd: '',
  running: false,
  permissionMode: null,
  apiKeySource: null,
  models: [],
  commands: [],
  cache: null,
  context: null,
  compacting: false,
  stopping: false,
  mcp: [],
  pr: null,
  account: 'main',
  accounts: [],
};

let state: State = {
  session: EMPTY_SESSION,
  status: 'Connecting',
  events: [],
  pending: [],
  recentFiles: [],
  live: [],
  runs: [],
  attention: [],
  findings: {},
  seen: {},
  outbox: storedOutbox(),
  ui: {
    connected: false,
    openFile: null,
    follow: storedFollow(),
    switcherOpen: false,
    repoPicker: false,
    beside: storedBeside(),
    sketch: null,
  },
};

const listeners = new Set<() => void>();
// A hidden page renders nothing: streamed text would re-render the chat every 80 ms on a phone in a pocket.
let stale = false;
export function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  setTitle();
  if (document.hidden) stale = true;
  else for (const l of listeners) l();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !stale) return;
    stale = false;
    for (const l of listeners) l();
  });
}

function setTitle() {
  const n = state.live.reduce((sum, c) => sum + (c.id === state.session.id ? state.pending.length : c.pending), 0);
  const title = n > 0 ? `(${n}) AgentView` : 'AgentView';
  if (document.title !== title) document.title = title;
}

// crypto.randomUUID only exists on secure origins; the phone and other Macs load over plain http.
export const uid = () =>
  crypto.randomUUID?.() ??
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

// Identifies this tab's event stream so a command lands on the chat this tab views.
export const cid = uid();

export function notice(text: string) {
  set((s) => ({ events: [...s.events, { id: uid(), kind: 'system', text, at: Date.now() }] }));
}

export function setUi(patch: Partial<UiState>) {
  // Opening a file any other way leaves the commit view.
  const rev = 'openFile' in patch && !('openRev' in patch) ? { openRev: null } : {};
  set((s) => ({ ui: { ...s.ui, ...rev, ...patch } }));
}

export const getState = () => state;

export function setFindings(review: ReviewFindings | null) {
  if (review) set((s) => ({ findings: { ...s.findings, [review.target]: review } }));
}

// Chat to ask for on the first connect, from a deep link.
export function presetChat(chat: string | null, sessionId: string | null) {
  set((s) => ({ session: { ...s.session, id: chat ?? s.session.id, sessionId: sessionId ?? s.session.sessionId } }));
}

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

// The folder the code pane shows: the worktree the agent last edited in, else the chat's folder.
export const codeDirOf = (s: State) => s.session.workDir || s.session.cwd;
export const useCodeDir = () => useStore(codeDirOf);

export const chatPath = (path: string) =>
  `${path}${path.includes('?') ? '&' : '?'}chat=${encodeURIComponent(state.session.id)}`;
export const api = (path: string) => apiUrl(chatPath(path));
