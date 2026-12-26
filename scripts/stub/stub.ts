// Stands in for the Mekk server and the hub: the desktop test copy
// (scripts/desktop-test.sh --stub) talks to it. STUB_IDLE=1 leaves no chat and no build running, STUB_LARGE=1 gives the
// tool pages (large.ts), the hub pages (hubLarge.ts) and Sessions long lists.
// The hub pages have the rows of hub.ts. POST /stub/hub with `empty` as the body clears them and `filled` brings them back.
// POST /stub/finance with `empty` leaves Finance without any data of yours, `stale` has no trades and no sync that
// works, and `filled` brings back the first data. What the page writes stays until then (finance.ts). A search for "slow" takes 8 seconds.
// POST /stub/chat scripts the open chat for energy measurements: `idle`, `running [chats]` (no new content) or
// `streaming [chats]` (20 appends a second), with 1 to 3 chats running.
// With STUB_LARGE=1 the chat c5 has 2000 messages (longChat.ts) and `three` on /stub/chat leaves three chats an hour ago:
// c8 finished, c2 asks and c1 still runs. `streaming` writes in the chat the window shows, and goes on there while it shows another.
// POST /stub/chat with `waiting` makes the second chat, c2, ask a question, with `questions` three at once; the answer
// ends the wait. A saved chat opens
// with the messages of the first chat.
// A prompt gets some steps and a streamed reply (prompt.ts), and what is sent meanwhile waits. POST /stub/pace with a number of
// milliseconds sets how long a step takes: 600000 keeps the chat at work. A routine that is due starts after one step and
// ends after two more (routines.ts).
// POST /stub/send passes server messages (one or a list, as JSON) to the windows that show the open chat.
// POST /stub/hold keeps a JSON list of events as the open chat's: it opens with the last 150, and paging
// reads the rest.
// POST /stub/get?path=/api/... answers that path with the body, as JSON, from then on.
// The code folder is project.ts: saves, new files, renames and deletes stay until the stub stops. POST /stub/file with
// `changed` adds a line to the file last read or saved, or to ?path, as another program would, so the next save gets 409.
// Source control is git.ts, without real git: a stage, a commit, a pull and a push change what it shows. POST /stub/git with
// `new` (a branch that was never pushed), `behind`, `unfetched`, `conflict` (a pull that stops) or `first` starts it again. With STUB_LARGE=1 ten files are changed.
// Terminals are term.ts, with a made-up shell: type `help` in one. POST /stub/term with `gone` ends the newest session, or ?id.
// POST /stub/fail?path=/api/...&status=500 refuses that path with the body as the error text, for every method or only
// for &method=POST; a path ending in * refuses all that start so, and the body
// `hook` stands for 30 lines of a failing git hook. DELETE /stub/fail clears them all, or one with ?path.
// POST /api/signin gives a sign-in that waits: Codex shows a code to type, any other login takes a pasted one. The code
// "wrong" fails and any other signs in: a Claude slot then holds sam@<slot>.example, or Personal's account after the code
// "same". Codex is done once POST /stub/signin says so.
// POST /stub/build with a state of build.ts (working, permission, command, question, round, approval, limit, retry, blocked, paused,
// check, done) as the body puts a build with a spec on the open chat. An answer or Resume there leads to working.
// The states of design.ts (design-choose to design-done) put a build with a design there.
// The chats b1 to b4 have builds on the engine (engine/chats.ts): a plan, a running build, a question and a finished one. With
// STUB_IDLE=1 they still open by id, and are not in the list until POST /stub/builds. POST /stub/engine with `asks` makes a
// task of the running build ask, and `check` ends its feature with a check that waits for you.
// Requests that are not a GET are recorded, a sync only when it sends an edit: GET /stub/writes lists them, with the status of
// a refused one, and DELETE /stub/writes empties the list.
// POST /stub/mark waits for what a command still changes, then puts an event id on every open stream and answers with it: an
// app that has seen the id has all that was sent before.
// STUB_APPS="mac=50001,phone=50002" gives each app an address of its own: its writes then say which app sent them, POST
// /stub/lose with `mac`, `phone` or both as the body cuts them off, and /stub/restore takes them back.
import chat from './fixtures/chat.json';
import diagram from './fixtures/diagram.json';
import earlier from './fixtures/earlier.json';
import { HOSTILE_DIAGRAMS } from './fixtures/hostileDiagrams';
import { TS_PROJECT } from './fixtures/tsProject';
import { PY_PROJECT } from './fixtures/pyProject';
import finance from './fixtures/finance.json';
import live from './fixtures/live.json';
import personal from './fixtures/personal.json';
import sessions from './fixtures/sessions.json';
import spawned from './fixtures/spawned.json';
import { ROW_WINDOW, type ChatEvent, type ClientMessage, type ServerState } from '../../shared/protocol';
import { pageBefore } from '../../server/src/session/eventLog';
import { BUILD_STATES, QUESTION, QUESTIONS, buildAfter, buildState, dropComments, takeComments } from './build';
import { deployAct, deployJob, deployStatus } from './deploy';
import { cardSketch, linkable, setSketch, sketchPage, sketchWrite, taskImage } from './boardSketches';
import { DESIGN_STATES, DesignBuild } from './design';
import { EngineChats } from './engine/chats';
import { financeGet, financeWrite, refreshed, setFinance } from './finance';
import { DROPPED, full, gitGet, gitWrite, HOOK, setGit } from './git';
import { hubSync, searchTranscripts, setHub, transcript } from './hub';
import { ASK_ALAN, boardInfo } from './hubRows';
import { largeGet } from './large';
import { LARGE_CHATS } from './longChat';
import { changeOnDisk, fillProject, projectChanges, projectGet, projectWrite, textOf } from './project';
import { setPace, Talk } from './prompt';
import { pullAct, pullDetail, pullFix, pulls } from './pulls';
import { scriptTerm, termSocket, termsReply, type TermSocket } from './term';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tsRequest } from '../../server/src/workspace/language/tsserver';
import { PyServer, pyQuery } from '../../server/src/workspace/language/pyright';
import type { PendingRequest } from '../../shared/protocol';
import { quoteSession } from '../../shared/finance/market';
import type { PlanKind, TravelData } from '../../shared/travel/travel';
import type { SetupRow, SignIn } from '../../shared/workspace/setup';
import type { ProviderLogin, Who } from '../../server/src/agent/types';
import { claudeAccounts, sameAccountRow } from '../../server/src/http/claudeAccounts';
import {
  MACRO,
  SECTOR_ETFS,
  WORLD_COMPANIES,
  WORLD_INDEXES,
  WORLD_UNIVERSE,
  worldRow,
  worldView,
  type WorldState,
} from '../../shared/finance/world';

const PORT = Number(process.env.STUB_PORT ?? 7788);
if (PORT === 7777 || PORT === 7790) throw new Error(`the stub must not take port ${PORT}, a live one`);
const IDLE = process.env.STUB_IDLE === '1';
const LARGE_ON = process.env.STUB_LARGE === '1';
const APPS = (process.env.STUB_APPS ?? '')
  .split(',')
  .filter(Boolean)
  .map((app) => ({ name: app.split('=')[0], port: Number(app.split('=')[1]) }));
const enc = new TextEncoder();

const shift = <T extends { at: number }>(events: T[], base: number) => events.map((e) => ({ ...e, at: base + e.at }));

// ?chat=c3 opens a finished chat whose reply has mermaid diagrams (valid, broken, wide); ?chat=c4 an empty new chat.
// ?chat=c6 a reply whose diagrams carry script payloads.
const hostile = {
  ...diagram,
  session: { ...diagram.session, id: 'c6' },
  events: [
    diagram.events[0],
    {
      ...diagram.events[1],
      text: `${HOSTILE_DIAGRAMS.map((d) => `\`\`\`mermaid\n${d}\n\`\`\``).join('\n\n')}\n\nThe end.`,
    },
    diagram.events[2],
  ],
};
chat.session.tree = { branch: 'chat/fix-login-12231622', dirty: 2 };
const empty = {
  ...chat,
  status: 'Idle',
  earlier: 0,
  recentFiles: [],
  events: [],
  session: { ...chat.session, id: 'c4', sessionId: null, running: false, context: 0 },
};

// The second running chat, c2, which made pull request 8.
const second = {
  ...empty,
  status: 'Working',
  session: { ...chat.session, id: 'c2', sessionId: 's2', running: true, pr: 8 },
};

// The second chat asks a question.
let waiting: typeof QUESTION | null = null;
// Three chats ran at once, and whether the finished one was opened since.
let three: { seen: boolean } | null = null;
// The chat the window shows.
let viewed = 'c1';
// The saved chats that were opened, as live ones.
const openedChats = new Map<string, object>();
// The chats that were written to.
const talks = new Map<string, Talk>();
// The chats with a build on the engine.
const engine = new EngineChats({
  event: (id, event) => {
    (talks.get(id)?.state.events ?? engine.events(id)).push(event);
    if (viewed === id) send({ type: 'event', event });
  },
  session: (id, patch) => {
    const talk = talks.get(id);
    if (talk) Object.assign(talk.state.session, patch);
    const { commands: _, mcp: __, ...session } = { ...stateOf(id).session, ...patch };
    if (viewed === id) send({ type: 'session', session });
  },
  listed: () => {
    send(runsMessage());
    sendLive();
  },
});
// When the build of the open chat began, as its last init said.
let begun = Date.now() - 60_000;
const runsMessage = () => ({ type: 'runs', runs: [...(IDLE ? [] : [buildRun(begun)]), ...engine.runList()] });
// An idle stub has runs only for a window that opens one of the engine's chats, until those are listed.
let buildsListed = !IDLE;
const runsFor = (id: string | null) => (!buildsListed && !engine.has(id) ? { type: 'runs', runs: [] } : runsMessage());
const engineRows = () =>
  !buildsListed || three
    ? []
    : engine.rows().map((c) => {
        const { title: _, ...talk } = talkRow(c.id);
        return talks.has(c.id) ? { ...c, ...talk } : c;
      });
const largeOf = (id: string | null) => (LARGE_ON && id ? LARGE_CHATS[id] : undefined);

function runs(id: string) {
  const talk = talks.get(id);
  if (talk) return talk.running;
  if (script?.mode === 'streaming' && script.into === id) return true;
  if (three) return id === 'c1' || id === 'c2';
  return !IDLE && id !== 'c5' && !engine.has(id);
}
function liveChats() {
  const now = Date.now();
  const row = (c: (typeof live)[number], lastActive = now) => {
    const running = runs(c.id);
    const asks = asksRow(talks.get(c.id)?.state.pending[0]);
    return { ...c, ...(IDLE && !running && { status: 'Idle' }), running, lastActive, ...asks };
  };
  const [first, second] = live;
  const asking = waiting?.until
    ? { running: true, pending: 0, later: waiting.until }
    : { running: true, pending: 1, ask: 'Question', request: waiting };
  const asks = waiting ? asking : {};
  // The titles of live.json stay outside the walk of three chats.
  const waits = { ...second, ...(three && { title: LARGE_CHATS.c2?.title, pr: undefined }) } as typeof second;
  const added = (id: string, more: object) => ({
    id,
    sessionId: LARGE_CHATS[id]?.sessionId,
    title: LARGE_CHATS[id]?.title,
    cwd: '/repo',
    provider: 'claude',
    pending: 0,
    status: 'Idle',
    running: runs(id),
    lastActive: now - 3_600_000,
    ...more,
  });
  return [
    row(first),
    { ...row(waits, three ? now - 50 * 60_000 : now), ...asks },
    ...(LARGE_ON ? [added('c5', runs('c5') ? { status: 'Working', lastActive: now } : {})] : []),
    ...(three ? [added('c8', { running: false, unseen: !three.seen })] : []),
    ...[...openedChats].map(([id, c]) => ({ ...c, ...(talks.has(id) && talkRow(id)) })),
    ...engineRows(),
    ...newChats.map(({ id, cwd }) => ({
      id,
      cwd,
      sessionId: `s-${id}`,
      provider: 'claude',
      pending: 0,
      ...talkRow(id),
    })),
  ];
}
// The chats ⌘N made.
const newChats: { id: string; cwd: string }[] = [];
// Saved from the first message on.
const newSaved = () =>
  newChats
    .filter(({ id }) => talks.get(id)?.title)
    .map(({ id, cwd }) => ({
      sessionId: `s-${id}`,
      title: talks.get(id)?.title,
      cwd,
      gitBranch: 'main',
      provider: 'claude',
      lastModified: Date.now(),
    }));
const talkRow = (id: string) => ({
  pending: 0,
  title: talks.get(id)?.title || 'New chat',
  running: runs(id),
  status: runs(id) ? 'Working' : 'Idle',
  lastActive: Date.now(),
  ...asksRow(talks.get(id)?.state.pending[0]),
});
// What the row of a chat says of its request, or of when it asks again.
function asksRow(request?: PendingRequest) {
  if (!request) return {};
  return request.until ? { pending: 0, later: request.until } : { pending: 1, request };
}
function sendLive() {
  send({ type: 'live', chats: liveChats() });
}
// The saved rows of the large stub's own chats.
const largeSaved = () =>
  Object.entries(LARGE_CHATS)
    .filter(([id]) => id === 'c5' || three)
    .map(([id, { sessionId, title }]) => ({
      sessionId,
      title,
      cwd: '/repo',
      gitBranch: 'main',
      provider: 'claude',
      lastModified: Date.now() - 3_600_000,
      ...(id === 'c8' && !three?.seen && { unseen: true }),
    }));
function leaveThree() {
  if (!LARGE_ON) return json({ error: 'three needs STUB_LARGE=1' }, 400);
  three = { seen: false };
  waiting = QUESTION;
  send(initMessages(viewed)[0]);
  sendLive();
  return json({ ok: true, watching: watching.size });
}

function stateOf(id: string | null) {
  const talk = talks.get(id ?? 'c1');
  if (talk) return talk.state;
  const own = largeOf(id);
  if (own && id) {
    const session = { ...chat.session, id, sessionId: own.sessionId, running: runs(id), pr: null };
    const status = session.running ? 'Working' : 'Idle';
    return { ...empty, status, session, pending: id === 'c2' && waiting ? [waiting] : [] };
  }
  if (id && engine.has(id)) return { ...empty, session: { ...empty.session, ...engine.session(id) } };
  const known = {
    c1: chat,
    c2: waiting ? { ...second, events: chat.events, pending: [waiting] } : second,
    c3: diagram,
    c4: empty,
    c6: hostile,
  }[id ?? 'c1'];
  // A chat a test added with /stub/send: the first chat's messages under its own id, not running.
  return (
    known ?? { ...chat, pending: [], session: { ...chat.session, running: false, id: id ?? '', sessionId: `s${id}` } }
  );
}

function initMessages(id: string | null, long = false) {
  const talk = talks.get(id ?? 'c1');
  if (talk && !long)
    return [{ type: 'init', state: talk.state, boot: 1 }, { type: 'live', chats: liveChats() }, runsFor(id)];
  // A build began before what its helpers did.
  const base = Date.now() - (build ? 125 * 60_000 : 60_000);
  begun = base;
  const state = stateOf(id);
  // No cache when idle: its countdown draws once a second, which the idle measurements must not count.
  const cache = { at: base, ttlMs: 3_600_000, readTokens: 1, writeTokens: 2 };
  const still = IDLE && !runs(id ?? 'c1');
  const session = still ? { ...state.session, running: false } : { ...state.session, ...(!IDLE && { cache }) };
  const idle = still ? { status: 'Idle', running: false } : {};
  const all = heldOf(id);
  const page = all && !long ? pageBefore(all, '') : { events: shift(state.events, base), earlier: state.earlier };
  return [
    { type: 'init', state: { ...state, ...idle, session, ...page }, boot: 1 },
    { type: 'live', chats: long ? longLive().map((c) => ({ ...c, ...idle, lastActive: Date.now() })) : liveChats() },
    runsFor(id),
    { type: 'attention', items: [] },
  ];
}

// A running build on the open chat, so its header shows the task line.
const buildRun = (at: number) => ({
  id: 'r1',
  kind: 'build',
  sessionId: 's1',
  chatId: 'c1',
  title: 'Build',
  what: '',
  startedAt: at,
  endedAt: null,
  state: 'running',
  why: '',
  round: 3,
  max: 9,
  nextAt: null,
  rounds: [],
  needsYou: false,
  phase: 'task',
  progress: '2 of 9',
  task: 'Clean up the session list (user, 27 Nov 21:52, compare the list in the reference shots): (1) a chat subtitle shows a helper branch, (2) idle rows need a ring dot, (3) build rows show Running',
});

let held: ChatEvent[] | null = null;
// The events of a chat that opens with the last page of them.
const heldOf = (id: string | null) => {
  if (id && engine.has(id)) return engine.events(id);
  return id && id !== 'c1' ? largeOf(id)?.events : held;
};

const frame = (m: unknown) => enc.encode(`data: ${JSON.stringify(m)}\n\n`);

// The open streams that show the scripted chat, c1.
const watching = new Set<ReadableStreamDefaultController<Uint8Array>>();
const send = (m: unknown) => {
  for (const c of watching) c.enqueue(frame(m));
};
let script: { mode: string; chats: number; since: number; into: string } | null = null;
let appends: Timer | undefined;

function scripted() {
  if (!script) return [];
  const { mode, chats, since, into } = script;
  const on = mode !== 'idle';
  // The window shows one of the large stub's chats.
  if (largeOf(into)) return [initMessages(into)[0], { type: 'live', chats: liveChats() }];
  const all = [...live, { ...live[1], id: 'c7', sessionId: 's7', title: 'Third running chat' }];
  return [
    {
      type: 'session',
      session: {
        ...chat.session,
        running: on,
        turn: on ? { startedAt: since, tokens: 1200 } : null,
      },
    },
    { type: 'status', text: on ? 'Working' : 'Idle' },
    {
      type: 'live',
      chats: all.map((c, i) => ({
        ...c,
        running: on && i < chats,
        status: on && i < chats ? 'Working' : 'Idle',
        lastActive: since,
      })),
    },
    { type: 'runs', runs: [] },
  ];
}

let build = '';
let design: DesignBuild | null = null;
const buildNow = () => buildState(design?.state() ?? BUILD_STATES[build](), live, chat.session);
function scriptBuild(name: string) {
  const designs = DESIGN_STATES.includes(name);
  if (!designs && !BUILD_STATES[name])
    return json({ error: `body: ${[...Object.keys(BUILD_STATES), ...DESIGN_STATES].join(', ')}` }, 400);
  build = name;
  dropComments();
  design?.close();
  design = designs ? new DesignBuild(name, showBuild) : null;
  return showBuild();
}
function showBuild() {
  const { flow, messages } = buildNow();
  canned.set('/api/chat/build-flow', flow);
  // The builds the chat started itself.
  canned.set('/api/chat/spawned', []);
  for (const m of messages) send(m);
  return json({ ok: true, watching: watching.size });
}
// What a command changes comes just after its answer.
let due = Promise.resolve();
function buildCommand(body: string) {
  const cmd = JSON.parse(body || '{}');
  if (design) return design.command(cmd);
  if (build && cmd.type === 'comments') {
    const event = takeComments(cmd);
    if (event) send({ type: 'event', event });
    return void showBuild();
  }
  const next = build && buildAfter(cmd);
  if (next) due = Bun.sleep(50).then(() => void scriptBuild(next));
}

// 20 appends a second to one reply; every 400 the reply ends and a new one starts, so its length stays real.
function stream() {
  const word = 'The session cookie is set after the password check. ';
  let n = 0;
  const into = viewed;
  const tell = (m: unknown) => viewed === into && send(m);
  let reply = { id: '', kind: 'assistant' as const, text: '', streaming: true, at: 0 };
  appends = setInterval(() => {
    if (n++ % 400 === 0) {
      reply.streaming = false;
      if (reply.id) tell({ type: 'event', event: reply });
      reply = { ...reply, id: `stream${Date.now()}`, text: '', streaming: true, at: Date.now() };
      heldOf(into)?.push(reply);
      tell({ type: 'event', event: reply });
    }
    const text = n % 40 === 0 ? '\n\n' : word.slice((n * 13) % 40, ((n * 13) % 40) + 12);
    tell({ type: 'append', id: reply.id, offset: reply.text.length, text });
    reply.text += text;
  }, 50);
}

function scriptChat(body: string) {
  if (body.trim() === 'waiting' || body.trim() === 'questions') {
    waiting = body.trim() === 'waiting' ? QUESTION : QUESTIONS;
    sendLive();
    return json({ ok: true, watching: watching.size });
  }
  if (body.trim() === 'three') return leaveThree();
  const [, mode = '', chats = '1'] = /^(idle|running|streaming)(?: ([1-3]))?$/.exec(body.trim()) ?? [];
  if (!mode) return json({ error: 'body: idle, waiting, questions, three, running [1-3] or streaming [1-3]' }, 400);
  clearInterval(appends);
  script = { mode, chats: Number(chats), since: Date.now(), into: viewed };
  for (const m of scripted()) send(m);
  if (mode === 'streaming') stream();
  return json({ ok: true, watching: watching.size });
}

// Every open stream, also of a chat that gets no news.
const streams = new Set<ReadableStreamDefaultController<Uint8Array>>();
let mark = 0;
const markFrame = () => enc.encode(`id: ${mark}\n\n`);
async function putMark() {
  await due;
  // Above those of a stub before this one, which the app may still know.
  mark = Math.max(mark + 1, Date.now());
  for (const c of streams) c.enqueue(markFrame());
  return json(mark);
}

const hasNews = (id: string | null) => !id || id === 'c1' || !!largeOf(id) || talks.has(id) || engine.has(id);

// The stream stays open after the init, as the server's does.
function events(id: string | null, long = false) {
  let open: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      open = c;
      streams.add(c);
      viewed = id ?? 'c1';
      c.enqueue(enc.encode('retry: 60000\n\n'));
      for (const m of initMessages(id, long)) c.enqueue(frame(m));
      if (hasNews(id)) {
        for (const m of [...scripted(), ...(build ? buildNow().messages : [])]) c.enqueue(frame(m));
        watching.add(c);
      }
      // An app that opens a new stream meanwhile gets the mark on that one.
      if (mark) c.enqueue(markFrame());
    },
    cancel() {
      streams.delete(open);
      watching.delete(open);
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

// Long content for the layout pass, sent when the page sets the cookie av-long=1: a 120-character chat title, a
// non-Latin title, a long file name, 100+ rows and 4+ digit numbers.
const LONG_TITLE =
  'Find out why the nightly export to the warehouse drops rows when a store changes its opening hours on a national holiday';
const NON_LATIN = 'Проверить экспорт 日本語のレポート Ærøskøbing';
const LONG_FILE =
  'src/session/a-rather-long-folder-name/the-session-store-migration-that-renames-every-column-in-place.ts';
const isLong = (req: Request) => /(^|;\s*)av-long=1/.test(req.headers.get('cookie') ?? '');
// With the cookie av-conflict=merge (rebase, cherry-pick) the status lists a conflicted file and the graph that
// operation (a rebase of fix-login onto main, a cherry-pick of e1e1e1e Fix the login redirect).
const CONFLICT_NAMES: Record<string, object> = {
  rebase: { onto: 'main', branch: 'fix-login' },
  'cherry-pick': { pick: { sha: 'e1e1e1e', subject: 'Fix the login redirect' } },
};
const withConflict = (req: Request, path: string, out: unknown) => {
  const operation = /(^|;\s*)av-conflict=([\w-]+)/.exec(req.headers.get('cookie') ?? '')?.[2];
  if (!operation) return out;
  const names = CONFLICT_NAMES[operation] ?? {};
  if (path === '/api/git/graph') return { ...(out as object), operation, ...names };
  if (path !== '/api/git/status') return out;
  const status = out as { files: unknown[] };
  return { ...status, files: [...status.files, { path: 'src/both.ts', status: 'M', staged: false, conflict: true }] };
};
const longChats = () => [
  { ...sessions.chats[0], sessionId: 'sL', title: LONG_TITLE },
  { ...sessions.chats[0], sessionId: 'sN', title: NON_LATIN },
  ...sessions.chats,
  ...Array.from({ length: 110 }, (_, i) => ({
    ...sessions.chats[1],
    sessionId: `sx${i}`,
    title: `Chat ${1000 + i * 37} about the store rollout`,
  })),
];
const longLive = () => [
  {
    ...live[0],
    id: 'cL',
    sessionId: 'sL',
    title: LONG_TITLE,
    running: false,
    status: 'Idle',
    edits: { add: 12840, del: 9311 },
  },
  { ...live[0], id: 'cN', sessionId: 'sN', title: NON_LATIN, running: false, status: 'Idle', pr: 12345 },
  ...live,
];
const longDir = (u: URL) =>
  u.searchParams.get('path')
    ? []
    : Array.from({ length: 2000 }, (_, i) => ({
        name: `file-${String(i).padStart(4, '0')}.ts`,
        dir: false,
        hidden: false,
      }));
const longStatus = () => ({
  branch: 'fix-the-nightly-warehouse-export-on-public-holidays',
  ahead: 1234,
  behind: 5678,
  hashes: {},
  files: [
    { path: LONG_FILE, status: 'M', staged: false },
    ...Array.from({ length: 120 }, (_, i) => ({
      path: `src/stores/store-${1000 + i}/hours.ts`,
      status: i % 3 ? 'M' : 'A',
      staged: i % 2 === 0,
    })),
  ],
});
const longLine = (i: number) =>
  `  const row${i} = await warehouse.export({ store: ${1000 + i}, day: holidays.next(day), columns: ['opening_hours', 'closing_hours', 'store_name', 'region', 'updated_at'], retry: 3 });`;
const longFileText = (changed: boolean) =>
  Array.from({ length: 5000 }, (_, i) =>
    i % 7 === 0
      ? longLine(i) + (changed && i % 10 === 0 ? ' // fixed' : '')
      : `  rows.push(${i}); // store ${1000 + i}`,
  ).join('\n') + '\n';
const longFile = () => ({ content: longFileText(true), original: longFileText(false) });
// A small file with two changes far apart, one on a line longer than the pane.
const loginText = (changed: boolean) => {
  const lines = Array.from({ length: 70 }, (_, i) =>
    i % 8 === 0 ? '' : `export const step${i} = (n: number) => n + ${i}; // step ${i}`,
  );
  lines[0] = "import { find } from './users';";
  lines[31] = `const ttl = ${changed ? 3600 : 0};`;
  if (changed) lines.splice(32, 0, 'const user = find(id);');
  lines.push(
    `const message = '${changed ? 'Your session has ended, so sign in again to go on where you left off' : 'Signed out'}. Nothing you wrote is lost: drafts stay on this device for thirty days.';`,
  );
  return `${lines.join('\n')}\n`;
};
fillProject({ text: loginText(true), head: loginText(false) }, LARGE_ON);
const longScrollback = () =>
  Array.from({ length: 3000 }, (_, i) =>
    i % 50 === 0
      ? `\x1b[31m✗\x1b[0m server/src/stores/store-${1000 + i}/hours.test.ts > exports the opening hours on a national holiday > ${'expected 24 rows, received 23 '.repeat(8)}`
      : `\x1b[32m✓\x1b[0m server/src/stores/store-${1000 + i}/hours.test.ts > row ${i} [${i % 97}ms]`,
  ).join('\r\n') + '\r\n\x1b[1m~/agentview\x1b[0m % ';
const longHoldings = (page: ReturnType<typeof financePage>) => ({
  ...page,
  holdings: [
    ...page.holdings.map((h) => ({
      ...h,
      quantity: h.quantity * 1000,
      costLocal: h.costLocal * 1000,
      valueLocal: h.valueLocal * 1000,
      valueNok: h.valueNok * 1000,
    })),
    {
      ...page.holdings[0],
      symbol: 'TSMC',
      name: '台湾積体電路製造 Taiwan Semiconductor Manufacturing Co Ltd',
      quantity: 12345,
      costLocal: 1234567,
      valueLocal: 2345678,
      valueNok: 25802458,
    },
  ],
});

// Travel: a current trip with a plan and a checklist, an upcoming one, an undated one and an archived one, dated
// from today so the states (Now, In N days, Past) stay true.
const DAY = 86_400_000;
const travelDay = (d: number) => ymd(Date.now() + d * DAY);
const trip = (id: string, name: string, from: string, to: string, more: object = {}) => ({
  id,
  name,
  from,
  to,
  notes: '',
  createdAt: Date.now() - 30 * DAY,
  ...more,
});
const plan = (
  id: string,
  d: number,
  kind: PlanKind,
  start: string,
  end: string,
  title: string,
  place: string,
  ref: string,
) => ({
  id,
  day: travelDay(d),
  kind,
  start,
  end,
  title,
  place,
  ref,
});
const travel = (): TravelData => ({
  trips: [
    trip('t1', 'Conference in Lisbon', travelDay(-1), travelDay(2), {
      calendar: true,
      notes: 'Door code of the flat: ask at the desk\nThe keys go back on the last day',
      plan: [
        plan('p1', -1, 'flight', '08:10', '11:40', 'OSL to LIS', '', 'XY123'),
        plan('p2', -1, 'hotel', '15:00', '', 'Hotel check-in', 'Baixa', ''),
        plan('p4', 0, 'event', '09:00', '17:30', 'Conference, day one', 'Congress centre', ''),
        plan('p3', 2, 'flight', '18:20', '23:50', 'LIS to OSL', '', 'XY124'),
      ],
      checklist: [
        { id: 'c1', text: 'Passport', done: true },
        { id: 'c2', text: 'Travel adapter', done: false },
      ],
    }),
    trip('t2', 'Cabin weekend', travelDay(19), travelDay(21)),
    trip('t3', 'Summer road trip', '', ''),
    trip(
      't5',
      'Walk through the western valleys with the cousins, the neighbours and both dogs, from the first hut to the last ferry home',
      travelDay(40),
      travelDay(47),
    ),
    trip('t4', 'Team offsite', travelDay(-60), travelDay(-58)),
  ],
  receipts: [
    {
      id: 'r1',
      tripId: 't1',
      file: 'r1.pdf',
      name: 'hotel.pdf',
      mime: 'application/pdf',
      merchant: 'Hotel Baixa',
      amount: 412,
      currency: 'EUR',
      date: travelDay(-1),
      category: 'Hotel',
      note: '',
      read: 'done',
      addedAt: Date.now() - DAY,
    },
  ],
});

// A file at a revision: the parent side (a `^` rev or a parent hash) has the old timeout.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);
// The files made in the stub that no commit has yet.
const newFiles = () =>
  projectChanges()
    .filter((f) => f.status === '?')
    .map(({ path }) => ({ path, additions: (textOf(path) ?? '').split('\n').length - 1, deletions: 0, new: true }));
const revFile = (u: URL) => {
  if (newFiles().some((f) => f.path === u.searchParams.get('path')))
    return { exists: false, binary: false, content: '' };
  if (u.searchParams.get('path')?.endsWith('.png')) return { exists: true, binary: false, image: true, content: '' };
  const rev = u.searchParams.get('rev') ?? '';
  const old = /\^1?$/.test(rev) || rev.startsWith('def5678');
  const lines = Array.from({ length: 30 }, (_, i) => `export const line${i} = ${i};`);
  lines[10] = `export const SESSION_MINUTES = ${old ? 15 : 60};`;
  // Each commit changed each file.
  if (/^[0-9a-f]{7,40}$/.test(rev))
    lines[20] = `export const file = '${u.searchParams.get('path')} at ${rev.slice(0, 7)}';`;
  return { exists: true, binary: false, content: `${lines.join('\n')}\n` };
};
const branchDiff = {
  files: [{ path: 'src/login.ts', additions: 3, deletions: 1 }],
  diff: 'diff --git a/src/login.ts b/src/login.ts\n--- a/src/login.ts\n+++ b/src/login.ts\n@@ -1,3 +1,5 @@\n-const ttl = 60;\n+const ttl = 3600;\n+const user = find(id);\n+return user;\n',
};

const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);

// `growth` is a trading day's, `wave` how slowly it goes up and down.
function closes(base: number, days: number, growth = 0.0004, wave = 9) {
  const now = Date.now();
  return Array.from({ length: days }, (_, i) => now - (days - 1 - i) * 86_400_000)
    .filter((t) => new Date(t).getUTCDay() % 6 !== 0)
    .map((t, i, all) => ({
      day: ymd(t),
      close:
        Math.round(
          base * (1 + 0.08 * Math.sin((i - all.length + 1) / wave)) * Math.exp((i - all.length + 1) * growth) * 100,
        ) / 100,
    }));
}

const WATCH = [
  { symbol: 'AAPL', name: 'APPLE INC', source: 'holding', last: 231.4, dayAbs: 1.9, dayPct: 0.83, ytdPct: 12.1 },
  { symbol: 'MSFT', name: 'MICROSOFT CORP', source: 'holding', last: 418.6, dayAbs: -2.2, dayPct: -0.52, ytdPct: 9.4 },
  { symbol: 'NVDA', name: 'NVIDIA Corp', source: 'user', last: 141.2, dayAbs: 3.8, dayPct: 2.77, ytdPct: 48.3 },
  { symbol: 'ASML', name: 'ASML Holding NV', source: 'user', last: 702.5, dayAbs: -9.1, dayPct: -1.28, ytdPct: -4.6 },
  { symbol: 'NVO', name: 'Novo Nordisk A/S', source: 'user', last: 68.9, dayAbs: null, dayPct: null, ytdPct: null },
  {
    symbol: 'SPY',
    name: 'SPDR S&P 500 ETF Trust',
    source: 'user',
    last: 598.2,
    dayAbs: -3.4,
    dayPct: -0.56,
    ytdPct: 18.4,
  },
  { symbol: 'QQQ', name: 'Invesco QQQ Trust', source: 'user', last: 512.7, dayAbs: 2.1, dayPct: 0.41, ytdPct: 21.9 },
  { symbol: 'EQNR', name: 'Equinor ASA', source: 'holding', last: 275, dayAbs: 2.4, dayPct: 0.88, ytdPct: 4.1 },
  {
    symbol: 'VWCE',
    name: 'Vanguard FTSE All-World UCITS ETF',
    source: 'holding',
    last: 130,
    dayAbs: 0.52,
    dayPct: 0.4,
    ytdPct: 11.6,
  },
  {
    symbol: 'XACT',
    name: 'XACT OBX Fund With A Rather Long Name For Wrapping',
    source: 'holding',
    last: 305,
    dayAbs: -1.5,
    dayPct: -0.49,
    ytdPct: 7.3,
  },
  // The second listing of a held company.
  { symbol: 'APC', name: 'Apple Inc', source: 'user', last: 198.6, dayAbs: 1.2, dayPct: 0.61, ytdPct: 9.8 },
] as const;
// A searched stock that is not on the watchlist: its page offers Add to watchlist.
const SEARCHED = {
  symbol: 'AMD',
  name: 'Advanced Micro Devices Inc',
  source: 'user',
  last: 162.3,
  dayAbs: 1.1,
  dayPct: 0.68,
  ytdPct: 5.2,
} as const;
type Watch = (typeof WATCH)[number] | typeof SEARCHED;
// The exchange and currency of those that are not on NASDAQ. NOVO B and XYZ are held without a quote.
const LISTED: Record<string, [string, string]> = {
  ASML: ['AEB', 'EUR'],
  EQNR: ['OSE', 'NOK'],
  VWCE: ['IBIS2', 'EUR'],
  XACT: ['OSE', 'NOK'],
  APC: ['IBIS', 'EUR'],
};

const entry = (w: Watch) => ({
  symbol: w.symbol,
  name: w.name,
  conid: w === SEARCHED ? 4391 : 1000 + (WATCH as readonly Watch[]).indexOf(w),
  exchange: LISTED[w.symbol]?.[0] ?? 'NASDAQ',
  secType: 'STK',
  currency: LISTED[w.symbol]?.[1] ?? 'USD',
  added: '2026-01-05',
  // The small portfolio holds two of them.
  source: LARGE_ON || smallPortfolio.some((h) => h.symbol === w.symbol) ? w.source : 'user',
});
const lastSunday = () => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() || 7));
  return d.setUTCHours(13, 46, 0, 0);
};
const afterClose = () => {
  const d = new Date();
  d.setUTCHours(22, 30, 0, 0);
  while (d.getTime() > Date.now() || quoteSession({ at: d.getTime() }, { currency: 'USD' }) !== 'after hours')
    d.setUTCDate(d.getUTCDate() - 1);
  return d.getTime();
};
const quoteOf = (w: Watch, at: number) => ({
  symbol: w.symbol,
  last: w.last,
  at,
  dayAbs: w.dayAbs,
  dayPct: w.dayPct,
  ytdPct: w.ytdPct,
  high52: Math.round(w.last * 112) / 100,
  low52: Math.round(w.last * 74) / 100,
  divYield: w.symbol === 'NVDA' || w.symbol === 'NVO' ? null : 0.6,
  hv: w.symbol === 'NVO' ? null : 24.5,
  iv: w.symbol === 'ASML' || w.symbol === 'NVO' ? null : 27.1,
});

function marketPage() {
  const at = Date.now() - 3_600_000;
  const priced = [...WATCH, SEARCHED];
  const gauge = (symbol: string, last: number, dayAbs: number) => ({ symbol, last, dayAbs, at });
  return {
    watchlist: WATCH.map(entry),
    earnings: {},
    options: {},
    syncing: false,
    closes: Object.fromEntries(priced.map((w) => [w.symbol, closes(w.last, 92)])),
    gauges: {
      VIX9D: gauge('VIX9D', 19.4, 1.2),
      VIX: gauge('VIX', 18.1, 0.6),
      VIX3M: gauge('VIX3M', 18.9, 0.2),
      VIX6M: gauge('VIX6M', 19.8, -0.1),
    },
    quotes: Object.fromEntries(priced.map((w) => [w.symbol, quoteOf(w, at)])),
    sync: { lastRun: at },
  };
}

function history(w: Watch) {
  if (w.symbol === 'SPY') return closes(w.last, 2557);
  if (w.symbol === 'QQQ') return closes(w.last, 3655, 0.0005);
  return closes(w.last, 3655, w.symbol === 'NVDA' ? 0.0012 : 0.0006, 13);
}

// Any watchlist symbol or the searched AMD: 10 years of closes (S&P 500 only 7, NVDA grew twentyfold),
// an earnings preview and an options snapshot.
// NVO has an earnings check with no IB insights, and no dividend, volatility or options; ASML has no quote IV, so its Sunday options snapshot gives the IV; AAPL's quote is after hours.
function stockPage(symbol: string | null) {
  const w = [...WATCH, SEARCHED].find((x) => x.symbol === symbol?.toUpperCase());
  if (!w) return null;
  const at = Date.now() - 3_600_000;
  const closed = w.symbol === 'ASML';
  const side = (bid: number, delta: number, breakEven: number) => ({
    bid,
    ask: bid + 0.4,
    iv: closed ? 28.4 : 27.1,
    delta,
    theta: -0.05,
    breakEven,
  });
  return {
    entry: entry(w),
    quote: quoteOf(w, w.symbol === 'AAPL' ? afterClose() : at),
    bars: history(w),
    earnings:
      w.symbol === 'NVO'
        ? { symbol: w.symbol, nextDate: null, kind: null, summary: '', at: null, checkedAt: at }
        : {
            symbol: w.symbol,
            nextDate: ymd(Date.now() + 40 * 86_400_000),
            kind: 'preview',
            summary: `Analysts expect ${w.name} to report higher revenue on stronger services sales, with margins close to last quarter.`,
            at: ymd(at),
            checkedAt: at,
          },
    options:
      w.symbol === 'NVO'
        ? null
        : {
            symbol: w.symbol,
            expiry: ymd(Date.now() + 91 * 86_400_000),
            strike: Math.round(w.last / 5) * 5,
            call: side(12.1, 0.52, w.last + 12.3),
            put: side(10.4, -0.48, w.last - 10.6),
            at: refreshed.get(w.symbol) ?? (closed ? lastSunday() : at),
          },
    watched: w !== SEARCHED,
  };
}

function worldData() {
  const at = Date.now() - 3_600_000;
  const priced = [...MACRO, ...WORLD_INDEXES, ...WORLD_COMPANIES, ...SECTOR_ETFS].filter((e) => e.conid);
  const macro: Record<string, number> = {
    'USD.NOK': 10.21,
    'EUR.NOK': 11.6,
    'EUR.USD': 1.08,
    TNX: 42.1,
    XAUUSD: 2650,
    BTC: 96_400,
    VIX: 18.1,
  };
  const last = (i: number) => macro[priced[i].symbol] ?? 1000 + i * 137;
  const quotes = Object.fromEntries(
    priced.map((e, i) => [e.key, { last: last(i), change: ((i % 5) - 2) * last(i) * 0.004, priorClose: null, at }]),
  );
  const world: WorldState = {
    resolved: { 'OMXC25.OMXC': { status: 'unavailable', reason: 'IB has no contract' } },
    quotes,
    historyFrom: {},
    opened: [],
    regions: {},
  };
  const hist: Record<string, ReturnType<typeof closes>> = Object.fromEntries(
    priced.map((e, i) => [e.key, closes(last(i), 400)]),
  );
  return { world, hist };
}

const worldPage = () => {
  const { world, hist } = worldData();
  return { ...worldView(world, hist, Date.now()), syncing: false };
};

const opened = () => [
  {
    key: 'AMD',
    conid: 4391,
    secType: 'STK',
    quote: 'SMART',
    at: Date.now() - 600_000,
    name: SEARCHED.name,
    exchange: 'NASDAQ',
    currency: 'USD',
  },
  {
    key: 'ROG.EBS',
    conid: 38_709_539,
    secType: 'STK',
    quote: 'EBS',
    at: Date.now() - 86_400_000,
    name: 'Roche Holding AG',
    exchange: 'EBS',
    currency: 'CHF',
  },
];

// A tracked key's instrument page from the same data; the opened AMD gets its stock page.
function instrumentPage(u: URL) {
  const key = u.searchParams.get('key');
  if (key === 'AMD')
    return {
      key,
      row: null,
      opened: opened()[0],
      quote: null,
      bars: [],
      historyFrom: null,
      status: 'ok',
      reason: null,
      loading: false,
      stock: stockPage(key),
    };
  const e = WORLD_UNIVERSE.find((x) => x.key === key);
  if (!e) return null;
  const { world, hist } = worldData();
  const row = worldRow(e, world, hist, Date.now());
  return {
    key: e.key,
    row,
    opened: null,
    quote: world.quotes[e.key] ?? null,
    bars: hist[e.key] ?? [],
    historyFrom: e.key === 'SPX.CBOE' ? hist[e.key][0].day : null,
    status: row.status,
    reason: row.reason,
    loading: false,
    stock: null,
  };
}

const searchHits = [
  { symbol: 'AMD', name: 'Advanced Micro Devices Inc', conid: 4391, exchange: 'NASDAQ', secType: 'STK' },
  { symbol: 'NVDA', name: 'NVIDIA Corp', conid: 1002, exchange: 'NASDAQ', secType: 'STK' },
];
const searchOf = (u: URL) => (u.searchParams.get('q') ?? '').trim().toLowerCase();
const search = (u: URL) => searchHits.filter((h) => `${h.symbol} ${h.name}`.toLowerCase().includes(searchOf(u)));

// A weekly buy over 230 weeks, older than the fixture's, so the transaction list needs Show all.
const olderBuys = (now: number) =>
  Array.from({ length: 230 }, (_, i) => ({
    ...finance.txns[0],
    key: `OLD${i}`,
    date: ymd(now - (90 + i * 7) * 86_400_000),
  }));

// Dividends, their tax and a fee in each of the five years before this one, less the further back.
const olderDividends = (now: number) =>
  [1, 2, 3, 4, 5].flatMap((back) => {
    const year = new Date(now).getFullYear() - back;
    const paid = (amount: number) => ({ amount, amountNok: amount });
    const sum = 2610 - back * 380;
    return [
      { ...finance.txns[7], key: `OD${back}`, date: `${year}-06-12`, ...paid(sum) },
      { ...finance.txns[7], key: `OT${back}`, date: `${year}-06-12`, type: 'tax', ...paid(-sum * 0.15) },
      { ...finance.txns[4], key: `OF${back}`, date: `${year}-10-02` },
    ];
  });

// Buys of Equinor before the sell in the fixture and after it, so its line has both. It is held with `--large` only.
const heldBuys = (now: number) =>
  [
    { key: 'EQNR1', back: 200, quantity: 120, price: 262.5 },
    { key: 'EQNR2', back: 24, quantity: 30, price: 268.4 },
  ].map(({ key, back, quantity, price }) => ({
    ...finance.txns[0],
    key,
    date: ymd(now - back * 86_400_000),
    symbol: 'EQNR',
    name: 'Equinor ASA',
    quantity,
    price,
    amount: -quantity * price,
    fee: 15,
    currency: 'NOK',
    amountNok: -quantity * price,
  }));

// Two of the fixture's holdings, one in each account, as a small portfolio is; `--large` has them all (large.ts).
const smallPortfolio = finance.holdings.filter((h) => ['AAPL', 'VWCE'].includes(h.symbol));
const nokOf = (rows: { valueNok: number | null }[]) => rows.reduce((sum, h) => sum + (h.valueNok ?? 0), 0);

// The value of both accounts on every weekday of the last 400 days: up over the year, down over the last month, with
// 20 000 paid in on the way. It ends at what the holdings are worth.
function snapshotsOf(now: number) {
  const days = Array.from({ length: 400 }, (_, i) => now - (399 - i) * 86_400_000).filter(
    (t) => new Date(t).getUTCDay() % 6 !== 0,
  );
  const shape = (i: number) => {
    const back = days.length - 1 - i;
    return 1 - back * 0.0006 + 0.03 * Math.sin(back / 14);
  };
  const paidIn = days.length - 69;
  return finance.accounts.flatMap(({ id }) => {
    const end = nokOf(smallPortfolio.filter((h) => h.accountId === id));
    const before = id === 'ASK' ? 1 - 20_000 / (end * shape(paidIn)) : 1;
    return days.map((t, i) => ({
      accountId: id,
      day: ymd(t),
      valueNok: Math.round(end * shape(i) * (i < paidIn ? before : 1)),
      twr: Math.round((shape(i) / shape(0) - 1) * 1e6) / 1e6,
    }));
  });
}

function financePage() {
  const now = Date.now();
  const day = 86_400_000;
  const accounts = finance.accounts.map((a, i) => ({
    ...a,
    updatedAt: now - (i ? 3 : 0) * day - 3_600_000,
    ...(a.lastError ? { lastError: { ...a.lastError, at: now - 3_600_000 } } : {}),
  }));
  return {
    ...finance,
    accounts,
    txns: [...finance.txns, ...heldBuys(now), ...olderBuys(now), ...olderDividends(now)],
    holdings: smallPortfolio.map((h) => ({ ...h, day: ymd(now) })),
    snapshots: snapshotsOf(now),
    syncing: false,
  };
}

// Seven used features over the last days, so Feature use shows Used with "Show all".
function featureUse() {
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const ids = ['tab:codex', 'tab:chat', 'tab:sessions', 'list:tasks', 'list:meetings', 'more:files', 'page:deploy'];
  const days = Object.fromEntries(
    [0, 2, 5].map((ago) => [day(ago), Object.fromEntries(ids.slice(ago).map((id, i) => [id, 3 + i]))]),
  );
  const clients = { [day(0)]: { 'tab:codex': { phone: 2, desktop: 1 } } };
  return { on: true, days, clients };
}

// Net worth on each of the last `days` days, up to `end` today: pay and the loan once a month, the investments daily.
function worthDays(days: number, end: { cash: number; investments: number; equity: number; pension: number }) {
  const now = Date.now();
  return Array.from({ length: days }, (_, i) => {
    const back = days - 1 - i;
    const months = (shift: number) => Math.floor((back + shift) / 30);
    const cash = end.cash - months(25) * 1500;
    const investments = Math.round(end.investments * (1 - back * 0.0004 + 0.02 * Math.sin(back / 9)));
    const equity = end.equity - months(18) * 4300;
    const pension = end.pension - months(2) * 2600;
    const total = cash + investments + equity + pension;
    return { day: ymd(now - back * 86_400_000), cash, investments, equity, pension, total };
  });
}

// Your own finances with made-up values: payslips up to this month (June with holiday pay, less pay in earlier years),
// an account that was last updated 50 days ago, and net worth for each day.
function personalPage(months = 14, days = 21, investments = nokOf(smallPortfolio)) {
  const now = Date.now();
  const today = ymd(now);
  const d = new Date(now);
  const payslips = Array.from({ length: months }, (_, i) => {
    const m = new Date(d.getFullYear(), d.getMonth() - months + 1 + i, 20);
    const month = `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`;
    const holiday = m.getMonth() === 5;
    const less = (d.getFullYear() - m.getFullYear()) * 1000;
    return {
      month,
      payDate: `${month}-20`,
      gross: (holiday ? 66000 : 52000) - less * 1.5,
      tax: holiday ? 0 : 16000 - less * 0.5,
      net: (holiday ? 65500 : 35500) - less,
      base: 50000,
      extras: holiday ? [{ label: 'Holiday pay', amount: 60000 }] : [],
      source: `${month}.txt`,
      edited: i === 12,
    };
  });
  const p = personal.data;
  const cash = p.cash.map((a, i) => ({ ...a, asOf: i ? ymd(now - 50 * 86_400_000) : today }));
  return {
    investments,
    data: {
      ...p,
      payslips,
      cash,
      mortgage: { ...p.mortgage, valueAsOf: today, asOf: today },
      pension: { ...p.pension, asOf: today },
      snapshots: worthDays(days, {
        cash: cash.reduce((sum, a) => sum + a.balance, 0),
        investments,
        equity: p.mortgage.propertyValue - p.mortgage.balance,
        pension: p.pension.balance,
      }),
    },
  };
}

const usageWindow = (pct: number, hours: number) => ({ pct, resetsAt: Date.now() + hours * 3_600_000 });

// The use of a week, sampled every half hour, and 30 days of tokens.
const usageSeries = () =>
  Array.from({ length: 7 * 48 }, (_, i) => ({
    at: Date.now() - (7 * 48 - i) * 1_800_000,
    fiveHour: Math.round((i % 10) * (4 + 4 * Math.abs(Math.sin(i / 60)))),
    week: Math.round((i < 200 ? 20 + i / 4 : (i - 200) * 0.43) * 10) / 10,
  }));
const usageDays = () =>
  Array.from({ length: 30 }, (_, i) => {
    const part = 1 + Math.sin(i / 2);
    return {
      day: ymd(Date.now() - (29 - i) * DAY),
      input: 90_000 * part,
      output: 60_000 * part,
      cacheWrite: 400_000 * part,
      cacheRead: 5_000_000 * part,
    };
  });

const mcpServer = (name: string, status: string, more: object = {}) => ({
  name,
  status,
  scope: 'user',
  type: 'stdio',
  command: `/usr/local/bin/${name}`,
  tools: [],
  ...more,
});
const mcpServers = () => [
  mcpServer('orders', 'failed', { error: 'The file /usr/local/bin/orders does not exist' }),
  mcpServer('claude.ai Mail', 'needs-auth', { type: 'claudeai', scope: 'claudeai' }),
  mcpServer('tickets', 'needs-auth', { type: 'http', command: 'https://tickets.example.com/mcp' }),
  mcpServer('docs', 'connected', { type: 'http', command: 'https://docs.example.com/mcp' }),
  mcpServer('database', 'connected', {
    scope: 'project',
    tools: [{ name: 'query', description: 'Reads rows with a query', readOnly: true }],
  }),
  mcpServer('browser', 'disabled'),
];

const html = { headers: { 'content-type': 'text/html; charset=utf-8' } };
const GET: Record<string, (u: URL) => unknown> = {
  '/api/mcp/probe': mcpServers,
  '/api/mcp/groups': () => ({}),
  '/api/usage': () => ({
    accounts: [
      {
        account: 'main',
        name: 'Account 1',
        latest: { at: Date.now(), fiveHour: usageWindow(42, 2.8), week: usageWindow(59, 102), models: [] },
        series: usageSeries(),
        days: usageDays(),
      },
      {
        account: 'codex',
        name: 'Codex',
        latest: { at: Date.now(), fiveHour: usageWindow(96, 0.5), models: [] },
        series: [],
        days: [],
      },
    ],
  }),
  '/api/chat/events': (u) => {
    const all = heldOf(u.searchParams.get('chat'));
    return all
      ? pageBefore(all, u.searchParams.get('before') ?? '', Number(u.searchParams.get('limit') ?? ROW_WINDOW))
      : { ...earlier, events: shift(earlier.events, Date.now() - 60_000) };
  },
  '/api/chat/spawned': (u) =>
    u.searchParams.get('session') === 's1'
      ? spawned.map((b, i) => ({
          ...b,
          lastActive: Date.now() - i * 49 * 60_000,
          ...(b.continuations && {
            continuations: b.continuations.map((c) => ({ ...c, lastActive: Date.now() - 20 * 60_000 })),
          }),
        }))
      : [],
  '/api/chat/subchats': () => [],
  '/api/assistant/changes': (u) => hubSync(JSON.stringify({ since: Number(u.searchParams.get('since')) })),
  // Asks nobody; the reply changes as the hub changes it.
  '/api/assistant/slack/ask': (u) => {
    const at = Date.now();
    const draft = 'Hi Grace, the new files are under Shared. I asked Alan for last year’s posters.';
    const fields = { draft, ask_first: JSON.stringify({ ...ASK_ALAN, at }) };
    const change = { table: 'items', id: u.searchParams.get('id'), profile: 'work', updated_at: at, fields };
    hubSync(JSON.stringify({ since: 0, changes: [change] }));
    return { status: 'asked', at, draft };
  },
  '/api/assistant/photo': () => ({ name: '00000000-0000-4000-8000-000000000001.jpg' }),
  '/api/assistant/transcripts/search': searchTranscripts,
  '/api/assistant/transcript': (u) => transcript(u) ?? json({ error: 'No transcript' }, 404),
  '/api/board': boardInfo,
  '/api/board/sketch': (u) => cardSketch(u) ?? json({ error: 'This task has no such sketch' }, 404),
  '/api/board/sketch/file': (u) => new Response(sketchPage(u), html),
  '/api/board/designs': linkable,
  '/api/board/designs/file': (u) => new Response(sketchPage(u), html),
  '/api/board/image': taskImage,
  '/api/deploy/status': deployStatus,
  '/api/deploy/rollback': deployJob,
  '/api/deploy/job/deploy-1': deployJob,
  '/api/assistant/autopilot': () => ({
    config: {
      enabled: false,
      dry_run: false,
      away: { from: '', to: '', backup: '', note: '' },
      escalate: [],
      manager: '',
      dms: false,
      min_confidence: 0.8,
      model: 'sonnet',
    },
    mode: 'off',
    watched: [],
    covered: [],
    push: { from: 0, to: 0 },
    texts: null,
    scan: null,
    cost: null,
    replies: [],
  }),
  '/api/sessions/seen': () => ({}),
  '/api/setup': (): SetupRow[] => [
    { id: 'claude:main', state: 'ok', text: 'The Personal Claude account is signed in' },
    ...[sameAccountRow(claudeLogins())].filter((r) => r !== null),
    { id: 'folder', state: 'ok', text: 'A project folder is set up' },
    { id: 'hub', state: 'ok', text: 'Mordin answers' },
    { id: 'phone', state: 'ok', text: 'The phone app has connected' },
    {
      id: 'scan:calendar:work',
      state: 'expired',
      text: 'The work calendar needs you to sign in',
      action: { label: 'Sign in', kind: 'connectors', value: 'alt' },
    },
  ],
  '/api/setup/accounts': () => ({ mac: 'Stub-Mac', accounts: claudeAccounts(claudeLogins()) }),
  '/api/travel': () => travel(),
  '/api/sketches': () =>
    ['order page', 'order page, narrow', 'checkout steps', 'empty basket', 'price tags', 'first ideas'].map((n, i) => ({
      name: `${n}.html`,
      path: `.mekk/sketches/${n}.html`,
      mtime: Date.now() - [0.01, 0.1, 1, 9, 12, 60][i] * DAY,
    })),
  '/api/sessions': () => [
    ...newSaved(),
    ...sessions.chats.map((c) => ({ ...c, lastModified: Date.now() - 3_600_000 })),
  ],
  '/api/paste': (u) => ({ path: `/tmp/pastes/${(u.searchParams.get('name') ?? 'file').replace(/[^\w.-]+/g, '-')}` }),
  '/api/repos': () => sessions.repos,
  '/api/folders': (u) => {
    const at = u.searchParams.get('path') || '/home';
    const folders: Record<string, string[]> = {
      '/home': ['Documents', 'work'],
      '/home/work': ['old-site', 'shop-app'],
    };
    return { path: at, ...(at !== '/home' && { parent: at.replace(/\/[^/]+$/, '') }), folders: folders[at] ?? [] };
  },
  '/api/new-chat': () => ({
    provider: 'claude',
    copies: true,
    branch: 'main',
    how: { place: 'copy', start: 'now', mode: 'auto' },
    models: empty.session.models,
    capabilities: empty.session.capabilities,
  }),
  ...projectGet(() => ({ content: loginText(true), original: loginText(false), mtime: 1 })),
  ...gitGet,
  '/api/git/branches': () => ({ branches: ['main', 'fix-login'], base: 'main' }),
  '/api/git/branch': () => ({
    ...branchDiff,
    base: 'main',
    commits: [
      { hash: 'abc1234', subject: 'Keep the user signed in for an hour after login', at: Date.now() - 3_600_000 },
      { hash: 'def5678', subject: 'Add a test', at: Date.now() - 7_200_000 },
    ],
  }),
  '/api/git/show': () => branchDiff,
  '/api/git/prs': () => [{ branch: 'fix-login', number: 7, url: 'https://github.com/o/r/pull/7', state: 'open' }],
  '/api/git/file': revFile,
  '/api/git/blob': () => new Response(PNG, { headers: { 'content-type': 'image/png' } }),
  '/api/git/tree': () => ({ paths: ['README.md', 'src/login.ts', 'src/old-auth.ts'], truncated: false }),
  '/api/git/output': () => ({
    runs: [
      { id: 4, args: ['status', '--porcelain=v2', '-b', '-z', '-uall'], at: Date.now() - 2000, ms: 12, code: 0 },
      {
        id: 3,
        args: ['push', 'origin', 'fix-login'],
        at: Date.now() - 4000,
        running: true,
        write: true,
        stdout: '',
        stderr: [
          ...Array.from({ length: 40 }, (_, i) => `pre-push: check ${i + 1} passed`),
          'Writing objects: 60%',
        ].join('\n'),
      },
      {
        id: 2,
        args: ['checkout', '-q', 'release', '--'],
        write: true,
        at: Date.now() - 60_000,
        ms: 41,
        code: 1,
        stdout: '',
        stderr:
          'error: Your local changes to the following files would be overwritten by checkout:\n\tsrc/login.ts\nPlease commit your changes or stash them before you switch branches.\nAborting',
      },
      {
        id: 1,
        args: ['commit', '-q', '-m', 'Add login retry'],
        write: true,
        at: Date.now() - 120_000,
        ms: 1830,
        code: 0,
        stdout: '',
        stderr: '',
      },
    ],
  }),
  '/api/git/reflog': () => ({
    entries: [
      {
        hash: full('abc1234'),
        selector: 'HEAD@{0}',
        action: 'rebase (finish): returning to refs/heads/fix-login',
        at: Date.now() - 600_000,
      },
      { hash: DROPPED, selector: 'HEAD@{1}', action: 'commit: Cache the session token', at: Date.now() - 7_200_000 },
    ],
    more: false,
  }),
  '/api/ts': () => ({ error: 'No tsserver in the stub' }),
  '/api/file/writer': () => ({ title: sessions.chats[0].title }),
  '/api/git/compare': (u) => ({
    ...branchDiff,
    files: [...branchDiff.files, ...(u.searchParams.get('b') === 'WORKTREE' ? newFiles() : [])],
    commits: [{ hash: 'def5678', subject: 'Add a test', at: Date.now() - 7_200_000 }],
  }),
  '/api/gh/prs': pulls,
  '/api/gh/pr/6': () => pullDetail(6),
  '/api/gh/pr/8': () => pullDetail(8),
  '/api/gh/pr/9': () => pullDetail(9),
  '/api/finance': financePage,
  '/api/finance/market': marketPage,
  '/api/finance/world': worldPage,
  '/api/finance/search': search,
  '/api/finance/opened': opened,
  '/api/finance/personal': () => personalPage(),
  '/api/feature-use': featureUse,
  '/api/build/design': () => null,
  '/api/connect': () => ({
    hostname: 'Studio',
    urls: [],
    running: 1,
    macs: [
      { name: 'Laptop', url: 'http://laptop.example:7777', running: 2, self: false },
      { name: 'Mini', url: 'http://mini.example:7777', running: 0, self: false },
    ],
  }),
  // Another stub on this computer is Laptop, 192.0.2.77 a Mac by name only, 192.0.2.78 is off, the rest are strangers.
  '/api/connect/who': (u) => {
    const address = u.searchParams.get('address') ?? '';
    const port = /^(?:http:\/\/)?localhost:(\d+)$/.exec(address)?.[1];
    if (port) return { who: 'mac', name: 'Laptop', url: `http://localhost:${port}` };
    if (address === '192.0.2.77') return { who: 'mac', name: 'Laptop', url: 'http://laptop.example:7777' };
    return { who: address === '192.0.2.78' ? 'nobody' : 'stranger' };
  },
  '/api/settings': () => ({
    deploy: false,
    featureUse: true,
    accountLabels: { main: 'Account 1', alt: 'Account 2', alt2: 'Account 3' },
  }),
};

const LONG: Record<string, (u: URL) => unknown> = {
  '/api/sessions': () => longChats().map((c) => ({ ...c, lastModified: Date.now() - 3_600_000 })),
  '/api/git/status': longStatus,
  '/api/dir': longDir,
  '/api/file': longFile,
  '/api/terms': () => [
    { id: 'k1', name: 'zsh' },
    { id: 'k2', name: 'bun test --watch server/src/stores/store-1000/hours.test.ts' },
  ],
  '/api/finance': () => longHoldings(financePage()),
};

const large = largeGet(GET);
const largeHoldings = (u: URL) =>
  (large['/api/finance']?.(u) as ReturnType<typeof financePage> | undefined)?.holdings ?? [];
const LARGE: typeof GET = LARGE_ON
  ? {
      ...large,
      '/api/sessions': (u) => [...largeSaved(), ...((large['/api/sessions']?.(u) ?? []) as object[])],
      '/api/finance/personal': (u) => personalPage(36, 3 * 365 + 1, nokOf(largeHoldings(u))),
    }
  : {};

const financePages = (u: URL) => ({
  get: (path: string) => financeGet(path, (LARGE[path] ?? GET[path])?.(u)),
  stock: stockPage,
});

// With the cookie av-slow=1 every answer but the event stream waits 700ms, so the loading states show.
const isSlow = (req: Request) => /(^|;\s*)av-slow=1/.test(req.headers.get('cookie') ?? '');

function keep(u: URL, body: unknown) {
  if (u.pathname === '/stub/hold') held = body as ChatEvent[];
  else canned.set(u.searchParams.get('path') ?? '', body);
  return json({ ok: true });
}

const canned = new Map<string, unknown>();
let failing: { path: string; method: string; status: number; error: string }[] = [];
const failFor = (method: string, path: string) =>
  failing.find(
    (f) =>
      (!f.method || f.method === method) &&
      (f.path.endsWith('*') ? path.startsWith(f.path.slice(0, -1)) : path === f.path),
  );
function setFail(req: Request, u: URL, body: string) {
  const path = u.searchParams.get('path') ?? '';
  failing = failing.filter((f) => path && f.path !== path);
  if (req.method === 'DELETE') return json(failing);
  const status = Number(u.searchParams.get('status') ?? 500);
  if (!path || !(status >= 400 && status <= 599))
    return json({ error: 'needs a path and a status from 400 to 599' }, 400);
  const error = body.trim() === 'hook' ? HOOK : body || 'Refused by the stub';
  failing.push({ path, method: u.searchParams.get('method') ?? '', status, error });
  return json(failing);
}
type Write = { method: string; path: string; body: string; refused?: number; app?: string };
const writes: Write[] = [];
// The server answers `view` with that chat's init on the window's own stream.
function view(body: string) {
  const asked = /^\{"type":"view","id":"([\w-]+)"\}$/.exec(body)?.[1];
  if (!asked) return;
  viewed = asked;
  send(initMessages(asked)[0]);
  // The init is c1 as it was before any state was put on it.
  if (asked === 'c1') sendStates();
}
function sendStates() {
  const other = talks.has('c1') || (script && largeOf(script.into));
  for (const m of other ? [] : scripted()) send(m);
  for (const m of build ? buildNow().messages : []) send(m);
}
function talkOf(id: string, state?: ServerState) {
  const held = talks.get(id);
  if (held) return held;
  const [init] = initMessages(id) as unknown as [{ state: ServerState }];
  const talk = new Talk(structuredClone(state ?? init.state), {
    tell: (m) => viewed === id && send(m),
    listed: sendLive,
  });
  talks.set(id, talk);
  return talk;
}
const TALK =
  'prompt queue steer send_now unqueue unqueue_all requeue change_queued interrupt set_model set_effort set_permission_mode set_review set_output_style permission later'.split(
    ' ',
  );
// What the window does in the chat it shows. A scripted build answers for itself.
function talked(body: string, chatId: string | null) {
  const msg = JSON.parse(body || '{}') as ClientMessage;
  // A question of the stub's own is put off in `answered`.
  if (msg.type === 'later' && !talks.has(chatId || viewed)) return;
  if (!build && TALK.includes(msg.type)) talkOf(chatId || viewed).take(msg);
}
// The server answers `new_session` with the init of a chat in that folder, which starts on its text.
type NewSession = Extract<ClientMessage, { type: 'new_session' }>;
function openNew(body: string) {
  const { type, cwd, text, how } = JSON.parse(body || '{}') as Partial<NewSession>;
  if (type !== 'new_session') return;
  const id = newChats.length ? `c4-${newChats.length}` : 'c4';
  viewed = id;
  const folder = cwd || chat.session.cwd;
  const [init] = initMessages('c4') as { type: string; state: typeof chat }[];
  const session = { ...empty.session, id, cwd: folder, cache: null, permissionMode: how?.mode ?? 'auto' };
  newChats.push({ id, cwd: folder });
  talkOf(id, { ...empty, events: [], session } as unknown as ServerState);
  send({ ...init, state: { ...empty, session } });
  if (text) talkOf(id).take({ type: 'prompt', text });
  sendLive();
}
// The server answers `open_session` with the saved chat's init and lists it among the open ones.
type Saved = { sessionId: string; title: string; cwd: string };
function openSaved(body: string) {
  const { type, sessionId } = JSON.parse(body || '{}') as { type?: string; sessionId?: string };
  if (type !== 'open_session') return;
  const read = LARGE['/api/sessions'] ?? GET['/api/sessions'];
  const row = (read(new URL('http://stub/')) as Saved[]).find((c) => c.sessionId === sessionId);
  if (!row) return;
  const { title, cwd } = row;
  const id = `saved-${row.sessionId}`;
  viewed = id;
  const [init] = initMessages('c1') as { type: string; state: typeof chat }[];
  const session = { ...init.state.session, id, sessionId: row.sessionId, title, cwd, running: false };
  openedChats.set(id, { ...live[0], id, sessionId: row.sessionId, title, cwd, running: false, status: 'Idle' });
  send({ ...init, state: { ...init.state, status: 'Idle', session } });
  sendLive();
}
// The window showed the finished chat of the three.
function sawFinished(u: URL) {
  if (!three || three.seen || u.searchParams.get('id') !== 's8') return;
  three.seen = true;
  sendLive();
  send({ type: 'seen', sessionId: 's8', unseen: false, failed: false });
}
// The answer to the question of a waiting chat.
function answered(body: string) {
  const { type, id, until, answers } = JSON.parse(body || '{}') as {
    type?: string;
    id?: string;
    until?: number;
    answers?: Record<string, string>;
  };
  if (!waiting || waiting.id !== id) return;
  if (type === 'later') {
    waiting = { ...waiting, until };
    send({ type: 'pending', request: waiting });
    return sendLive();
  }
  if (type !== 'answer') return;
  const step = `${id}-step`;
  const { questions } = waiting as { questions?: unknown };
  const said = Object.entries(answers ?? {}).map(([question, answer]) => `"${question}"="${answer}"`);
  const text = `Your questions have been answered: ${said.join(', ')}. You can now continue with these answers in mind.`;
  const call = {
    id: step,
    kind: 'tool_use',
    name: 'AskUserQuestion',
    input: { questions },
    summary: '',
    at: Date.now(),
  };
  const result = { id: `${step}r`, kind: 'tool_result', toolUseId: step, text, isError: false, at: Date.now() };
  if (viewed === 'c2') for (const event of [call, result]) send({ type: 'event', event });
  waiting = null;
  send({ type: 'resolved', id });
  sendLive();
}
function acted(u: URL, body: string) {
  if (u.pathname === '/api/cmd') command(body, u.searchParams.get('chat'));
  if (u.pathname === '/api/sessions/seen') sawFinished(u);
}
function command(body: string, chatId: string | null) {
  talked(body, chatId);
  view(body);
  openNew(body);
  openSaved(body);
  answered(body);
  engine.command(chatId || viewed, JSON.parse(body || '{}'));
  buildCommand(body);
}
function sendAll(messages: Parameters<typeof send>[0][]) {
  for (const m of messages) send(m);
  return json({ ok: true, watching: watching.size });
}
const SYNC = '/api/assistant/sync';
function record(req: Request, u: URL, body: string, refused?: number, app?: string) {
  if (req.method === 'GET' || (u.pathname === SYNC && body.includes('"changes":[]'))) return;
  const row: Write = {
    method: req.method,
    path: u.pathname + u.search,
    body: body.slice(0, 4000),
    ...(refused && { refused }),
    ...(app && { app }),
  };
  writes.push(row);
  return row;
}
const scriptHub = (state: string) =>
  setHub(state) ? json({ ok: true }) : json({ error: 'body: empty or filled' }, 400);
const scriptFinance = (state: string) =>
  setFinance(state) ? json({ ok: true }) : json({ error: 'body: empty, stale or filled' }, 400);
function scriptFile(body: string, u: URL) {
  if (body.trim() !== 'changed') return json({ error: 'body: changed' }, 400);
  const path = changeOnDisk(u.searchParams.get('path') ?? undefined);
  return path ? json({ path }) : json({ error: 'no such file in the project' }, 404);
}
// What a test sends the stub itself, by path under /stub.
function listBuilds() {
  buildsListed = true;
  send(runsMessage());
  sendLive();
  return json({ ok: true });
}

const SCRIPTS: Record<string, (body: string, u: URL) => Response | Promise<Response>> = {
  hub: (body) => scriptHub(body.trim()),
  finance: (body) => scriptFinance(body.trim()),
  chat: scriptChat,
  pace: (body) => (setPace(Number(body)) ? json({ ok: true }) : json({ error: 'body: 10 to 600000 (ms)' }, 400)),
  build: (body) => scriptBuild(body.trim()),
  builds: listBuilds,
  mark: putMark,
  lose: (body) => connect(body, false),
  restore: (body) => connect(body, true),
  engine: (body) => json({ ok: engine.play(body.trim()) }),
  sketch: (body) =>
    setSketch(body.trim(), send) ? json({ ok: true }) : json({ error: 'body: drawing, failed or done' }, 400),
  file: scriptFile,
  git: (body) =>
    setGit(body.trim())
      ? json({ ok: true })
      : json(
          {
            error:
              'body: first, new, behind, unfetched, conflict, conflict-outside, staged-outside, slow-stage or failing-stage',
          },
          400,
        ),
  term: (body, u) => {
    const ended = scriptTerm(body, u);
    return ended ? json(ended) : json({ error: 'body: gone, with a terminal open' }, 400);
  },
  send: (body) => sendAll([JSON.parse(body)].flat()),
  hold: (body, u) => keep(u, JSON.parse(body)),
  get: (body, u) => keep(u, JSON.parse(body)),
};
const terminals = (req: Request, u: URL) =>
  u.pathname === '/api/terms' && !isLong(req) ? json(termsReply(req.method, u)) : null;
const fileWrite = (method: string, u: URL, body: string) =>
  projectWrite(method, u, body) ?? sketchWrite(method, u.pathname, body, send);
async function repoWrite(req: Request, u: URL, body: string, row?: Write) {
  const res = await gitWrite(req.method, u.pathname, body);
  if (row && res && !res.ok) row.refused = res.status;
  return res;
}
// A search for "slow" takes long enough for a picture of it.
function searchWait(u: URL) {
  if (u.pathname === '/api/finance/search') return searchOf(u) === 'slow' ? 8000 : 0;
  return u.pathname === '/api/git/search' && u.searchParams.get('q') === 'slow' ? 20_000 : 0;
}

// A new chat with "slow" in its words takes long enough for a picture of how it starts.
const startWait = (u: URL, body: string) =>
  u.pathname === '/api/cmd' && body.includes('"new_session"') && body.includes('slow') ? 5000 : 0;

// Null for the sign-in, which answers with the server's own (signInReply).
function stubWord(req: Request, u: URL, body: string) {
  const name = u.pathname.slice('/stub/'.length);
  if (name === 'signin') return null;
  if (name === 'fail') return setFail(req, u, body);
  if (SCRIPTS[name]) return SCRIPTS[name](body, u);
  return json({ error: `no such state, use ${Object.keys(SCRIPTS).join(', ')}, fail or signin` }, 404);
}

// What is refused when something new landed since it was shown.
const acts = (method: string, u: URL, body: string) => pullAct(method, u.pathname, body) ?? deployAct(method, u, body);

async function recorded(req: Request, app?: string) {
  const u = new URL(req.url);
  if (u.pathname === '/stub/writes') return json(req.method === 'DELETE' ? writes.splice(0) : writes);
  const body = await req.text();
  const said = u.pathname.startsWith('/stub/') && stubWord(req, u, body);
  if (said) return said;
  const fail = failFor(req.method, u.pathname);
  const row = record(req, u, body, fail?.status, app);
  if (fail) return json({ error: fail.error }, fail.status);
  await Bun.sleep(startWait(u, body));
  acted(u, body);
  if (canned.has(u.pathname)) return json(canned.get(u.pathname));
  const built = await engine.reply(req.method, u, body);
  if (built) return built;
  const designed = await design?.reply(req.method, u, body);
  if (designed) return designed;
  if (u.pathname === SYNC) return json(hubSync(body));
  const git = await repoWrite(req, u, body, row);
  if (git) return git;
  const wrote = fileWrite(req.method, u, body);
  if (wrote) return json(wrote.body, wrote.status);
  const fix = pullFix(req.method, u.pathname, body);
  if (fix) return json(fix);
  const act = acts(req.method, u, body);
  if (act) return json(act.body, act.status);
  await Bun.sleep(searchWait(u));
  return (
    terminals(req, u) ?? signInReply(req, u, body) ?? financeWrite(req.method, u, body, financePages(u)) ?? answer(req)
  );
}

const serve = (port: number, app?: string) =>
  Bun.serve<TermSocket>({
    port,
    hostname: '127.0.0.1',
    idleTimeout: 0,
    fetch(req, server) {
      const term = new URL(req.url).searchParams.get('term');
      if (term !== null && server.upgrade(req, { data: { term: isLong(req) ? '' : term } })) return;
      // Read the whole body first: answering a large POST before reading it breaks the proxied connection.
      const res = isRealPy(req) ? realPy(req) : isRealTs(req) ? realTs(req) : recorded(req, app);
      return isSlow(req) && !req.url.includes('/api/events') ? Bun.sleep(700).then(() => res) : res;
    },
    websocket: {
      ...termSocket,
      open: (ws) => (ws.data.term ? termSocket.open(ws) : void ws.send(longScrollback())),
    },
  });
serve(PORT);
const reached = new Map(APPS.map(({ name, port }) => [name, serve(port, name)]));

// A lost app's address refuses, as that of a server that is gone. PORT stays, so a test can still take it back.
async function connect(body: string, on: boolean) {
  const names = body.trim().split(/\s+/).filter(Boolean);
  const apps = APPS.filter((app) => !names.length || names.includes(app.name));
  if (!apps.length || names.length > apps.length) return json({ error: `body: ${APPS.map((a) => a.name)}` }, 400);
  for (const { name, port } of apps) {
    const server = reached.get(name);
    if (on && !server) reached.set(name, serve(port, name));
    if (on) continue;
    reached.delete(name);
    await server?.stop(true);
  }
  return json({ ok: true });
}

const reply = (out: unknown) => (out instanceof Response ? out : json(out));

// With the cookie av-ts=1, /api/ts asks a real tsserver about TS_PROJECT, written to a temp folder on first use.
let tsRoot = '';
const isRealTs = (req: Request) =>
  new URL(req.url).pathname === '/api/ts' && /(^|;\s*)av-ts=1/.test(req.headers.get('cookie') ?? '');
function realTs(req: Request) {
  if (!tsRoot) {
    tsRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-e2e-ts-')));
    for (const [rel, text] of Object.entries(TS_PROJECT)) {
      mkdirSync(path.dirname(path.join(tsRoot, rel)), { recursive: true });
      writeFileSync(path.join(tsRoot, rel), text);
    }
  }
  return req
    .json()
    .then((b) =>
      tsRequest(
        tsRoot,
        b.path,
        b.text,
        b.op,
        b.pos,
        b.entry,
        b.name,
        b.others,
        b.end,
        b.item,
        b.refactor,
        b.paste,
      ).then(json),
    );
}

// With the cookie av-py=1, /api/ts asks the pyright-langserver at E2E_PYRIGHT about PY_PROJECT, written to a temp
// folder with a space in its name on first use.
let pyServer: PyServer | null = null;
const isRealPy = (req: Request) =>
  new URL(req.url).pathname === '/api/ts' && /(^|;\s*)av-py=1/.test(req.headers.get('cookie') ?? '');
function realPy(req: Request) {
  if (!pyServer?.running) {
    const root = path.join(realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-e2e-py-'))), 'my project');
    for (const [rel, text] of Object.entries(PY_PROJECT)) {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      writeFileSync(path.join(root, rel), text);
    }
    pyServer = new PyServer(root, root, process.env.E2E_PYRIGHT ?? 'pyright-langserver');
  }
  const server = pyServer;
  return req
    .json()
    .then((b) => pyQuery(server, b.path, b.text, b.op, b.pos, b.name, b.others, b.entry, b.end, b.item).then(json));
}

const SLOTS: Record<string, string> = { 'claude:main': 'Personal', 'claude:alt': 'Work', 'claude:alt2': 'Enterprise' };
const PERSONAL: Who = { signedIn: true, email: 'sam@example.com', org: "Sam's organisation", orgId: 'org-main' };
const who: Record<string, Who> = {
  'claude:main': PERSONAL,
  'claude:alt': { signedIn: true, email: 'sam@work.example', org: 'Example Ltd', orgId: 'org-alt' },
};
const claudeLogins = (): ProviderLogin[] =>
  Object.entries(SLOTS).map(([id, slot]) => ({
    id,
    name: `The ${slot} Claude account`,
    state: who[id] ? 'in' : 'none',
    run: null,
    account: { slot, who: who[id] ?? null },
  }));

let signIn: SignIn | null = null;
function takeCode(code: string): SignIn | null {
  if (!signIn) return null;
  if (code === 'wrong') return { ...signIn, state: 'failed', error: 'Invalid code' };
  const { id, slot } = signIn;
  if (slot) {
    const name = slot.toLowerCase();
    const own = { signedIn: true, email: `sam@${name}.example`, org: `${slot} Ltd`, orgId: `org-${name}` };
    who[id] = code === 'same' ? PERSONAL : own;
  }
  return { ...signIn, state: 'done' };
}
const newSignIn = (id: string): SignIn => {
  const paste = id !== 'codex';
  const page = { id, slot: SLOTS[id], state: 'waiting' as const, paste, url: 'https://example.com/sign-in' };
  return paste ? page : { ...page, userCode: 'ABCD-12345' };
};
// By method and path, with the body of the request.
const SIGN_IN: Record<string, (sent: { id: string; code: string }) => SignIn | null> = {
  'GET /api/signin': () => signIn,
  'DELETE /api/signin': () => null,
  'POST /api/signin': ({ id }) => newSignIn(id),
  'POST /api/signin/code': ({ code }) => takeCode(code),
  'POST /stub/signin': () => signIn && { ...signIn, state: 'done' },
};
function signInReply(req: Request, u: URL, body: string) {
  const next = SIGN_IN[`${req.method} ${u.pathname}`];
  if (!next) return null;
  signIn = next(JSON.parse(body || '{}'));
  if (req.method === 'DELETE') return json({ ok: true });
  return signIn ? json(signIn) : json({ error: 'No sign-in' }, 404);
}

function answer(req: Request) {
  const u = new URL(req.url);
  if (u.pathname === '/api/events') return events(u.searchParams.get('chat'), isLong(req));
  if (u.pathname === '/api/cmd') return json({ ok: true });
  if (u.pathname === '/api/finance/sync') return json({ syncing: false, message: 'Synced less than 10 minutes ago' });
  if (u.pathname === '/api/finance/open') return json({ key: 'AMD' });
  if (u.pathname === '/api/finance/instrument') {
    const inst = instrumentPage(u);
    return inst ? json(inst) : json({ error: 'Not on Markets or opened' }, 404);
  }
  if (u.pathname === '/api/finance/stock') {
    const stock = stockPage(u.searchParams.get('symbol'));
    return stock ? json(stock) : json({ error: 'Not on the watchlist' }, 404);
  }
  const get = (isLong(req) ? LONG[u.pathname] : undefined) ?? LARGE[u.pathname] ?? GET[u.pathname];
  if (get) return reply(withConflict(req, u.pathname, financeGet(u.pathname, get(u))));
  if (process.env.STUB_LOG) console.error('stub: unhandled, answered []', req.method, u.pathname);
  return json([]);
}

console.log(`stub on :${PORT}`);
