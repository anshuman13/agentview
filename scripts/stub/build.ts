// The states of a build on the stub's open chat, for POST /stub/build. The flow comes from the server's own rule, so a
// state shows what a real spec, run and list of agents would.
import { buildFlow } from '../../shared/build/flow';
import { commentsText, specWaits } from '../../shared/build/comments';
import type { ChatRun, LiveAgent, PendingRequest, SpecComment } from '../../shared/protocol';

const MIN = 60_000;
// Longer than two lines, with the requirements a real spec names after a task.
const LONG_TASK =
  'Memory page on the phone, with what each chat learned, Undo on a saved line and the chat it came from one tap away (M2, V1)';
const LANES: [string, string[]][] = [
  [
    'Start',
    [
      'Read the old screens',
      'Colours in one file',
      'Icons in one file',
      'Sizes and type',
      'Buttons',
      'Fields',
      'Menus',
      'Dialogs',
      'Lists',
      'Cards',
      'Tabs',
      'Empty pages',
      'Error lines',
      'Toasts',
      'Headers',
      'Sidebar',
      'Status bar',
      'Shortcuts',
      'Light theme',
      'Grey page icons',
      'The new palette',
      'Sent message shows at once',
    ],
  ],
  [
    'Desktop',
    [
      'Finished turns fold, no size jump',
      'Retry, and a chat opens where you left it',
      'The line above the box',
      'Seen marks in Sessions',
      'What needs you on Home',
      'Keys and one search',
      'Setup rows on Home',
      'Memory page and what a chat learned',
    ],
  ],
  ['Phone', ['Seen from the server', 'Waiting messages', LONG_TASK]],
  ['Last, alone', ['Measure', 'Docs and final checks']],
];

// The spec with the first `done` tasks ticked and a marker behind the tasks that have one.
function spec(done: number, doing: Record<number, string>, aside: Record<number, string> = {}) {
  let n = 0;
  const line = (text: string) => {
    n += 1;
    if (aside[n]) return `- [~] ${text} (skipped: ${aside[n]})`;
    return n <= done ? `- [x] ${text}` : `- [ ] ${text}${doing[n] ? ` (in progress: ${doing[n]})` : ''}`;
  };
  return `# New look\n\n## Tasks\n${LANES.map(([lane, tasks]) => `\n### ${lane}\n\n${tasks.map(line).join('\n')}\n`).join('')}`;
}

const DOING = { 23: 'test', 29: 'build', 30: 'build', 33: 'build' };
const BASH: PendingRequest = {
  id: 'ask-bash',
  kind: 'permission',
  toolName: 'Bash',
  title: 'Can it run this command?',
  input: { command: 'bun install' },
  canAlwaysAllow: true,
};
// Longer than the card shows at first.
const LONG: PendingRequest = {
  ...BASH,
  id: 'ask-long',
  input: {
    command: `${Array.from({ length: 14 }, (_, i) => `bun run import --shop ${i + 1} &&`).join('\n')}\necho done`,
  },
};
export const QUESTION: PendingRequest = {
  id: 'ask-colour',
  kind: 'question',
  questions: [
    {
      question: 'Which colour marks a running chat?',
      header: 'Colour',
      options: [
        { label: 'Cyan', description: 'As on the phone' },
        { label: 'Grey', description: 'Quiet' },
      ],
    },
  ],
};
// Three at once: one with a preview, one that takes several, one without descriptions.
export const QUESTIONS: PendingRequest = {
  id: 'ask-import',
  kind: 'question',
  questions: [
    {
      question: 'How should the import handle a shop that is closed?',
      header: 'Closed shops',
      options: [
        {
          label: 'Skip it',
          description:
            'The import goes on with the next shop and lists the skipped ones at the end. Their prices stay as they were yesterday, so a shop that opens late shows old prices until the next night.',
          preview:
            '**Skipped shops**\n\n- North Street\n- Harbour\n\n```ts\nfor (const shop of shops) {\n  if (!shop.open) {\n    skipped.push(shop.name);\n    continue;\n  }\n  await load(shop);\n}\n```\n\nThe list goes out with the morning mail.',
        },
        {
          label: 'Wait for it',
          description:
            'The import tries again every ten minutes until the shop answers. Nothing is missing, but it can end after opening time.',
          preview: 'Tries again at 02:10, 02:20 and 02:30.',
        },
        { label: 'Stop the import', description: 'Nothing is written, and you get a message.' },
      ],
    },
    {
      question: 'Which reports should it write?',
      header: 'Reports',
      multiSelect: true,
      options: [
        { label: 'Sales per shop', description: 'One line per shop and day.' },
        { label: 'Missing prices', description: 'Every product without a price, with the shop that sells it.' },
        { label: 'Slow shops', description: 'Shops that took longer than a minute.' },
      ],
    },
    {
      question: 'When should it run?',
      header: 'Time',
      options: [
        { label: 'At 02:00', description: '' },
        { label: 'At 05:00', description: '' },
      ],
    },
  ],
};

type State = {
  // The build's title and its own events, when it is not the build of the new look.
  title?: string;
  events?: object[];
  md?: string;
  run?: Partial<ChatRun>;
  // The tasks with a live helper.
  helpers?: number[];
  asks?: PendingRequest;
  running?: boolean;
};

const at = (ms: number) => new Date(Date.now() + ms).toTimeString().slice(0, 5);
const paused = (why: string, more: Partial<ChatRun> = {}): Partial<ChatRun> => ({ state: 'paused', why, ...more });
const stopped = { 23: 'test', 30: 'build' };

export const BUILD_STATES: Record<string, () => State> = {
  working: () => ({ helpers: [30, 33] }),
  permission: () => ({ helpers: [30, 33], asks: BASH }),
  command: () => ({ helpers: [30, 33], asks: LONG }),
  question: () => ({ helpers: [30, 33], asks: QUESTION }),
  round: () => ({ md: spec(22, { ...DOING, 23: 'test, round 2, 2 of 9 failed' }), helpers: [30, 33] }),
  approval: () => ({
    md: spec(0, {}),
    run: paused('Approve the spec: Build all', { phase: 'spec', needsYou: true }),
    running: false,
  }),
  limit: () => ({
    md: spec(22, stopped),
    run: paused(`Waiting for the 5-hour reset at ${at(98 * MIN)}`, { nextAt: Date.now() + 99 * MIN }),
    running: false,
  }),
  retry: () => ({
    md: spec(22, stopped),
    run: paused(`Retrying at ${at(5 * MIN)}, connection failed`, { nextAt: Date.now() + 5 * MIN, retries: 2 }),
    running: false,
  }),
  blocked: () => ({
    md: spec(26, { 27: 'build' }),
    run: paused('Needs you: a task is blocked', {
      needsYou: true,
      rounds: [{ round: 1, at: Date.now(), outcome: 'blocked', line: 'The hub does not answer on its test port.' }],
    } as Partial<ChatRun>),
    running: false,
  }),
  // The helpers go on.
  paused: () => ({ run: paused('Paused by you'), helpers: [30, 33], running: false }),
  rest: () => ({ md: spec(22, stopped), run: paused('Paused by you'), running: false }),
  check: () => ({ md: spec(35, {}), run: { phase: 'check', why: 'Final check and review' } }),
  done: () => ({
    md: spec(35, {}, { 27: 'needs a sign-in' }),
    run: {
      state: 'done',
      phase: 'recap',
      progress: '34 of 35',
      why: '34 of 35 done, 1 skipped, checks passed',
      endedAt: Date.now(),
      check: { result: 'passed', findings: [], fixes: 0 },
      base: 'abc1234',
    },
    running: false,
  }),
};

const hash = (n: number) => (0x1a2b3c4 + n * 7919).toString(16).slice(0, 7);
const TASKS = LANES.flatMap(([, tasks]) => tasks);
const proofs = TASKS.map((task, i) => ({
  task,
  commits: Array.from({ length: i % 3 === 1 ? 1 : 2 }, (_, k) => ({
    hash: hash(i * 2 + k),
    subject: k ? `Test ${task.toLowerCase()}` : task,
  })),
}));

// The main agent's reply with the lines it writes for the server; at the end it says nothing else.
const reply = (done: boolean) => ({
  id: 'build-reply',
  kind: 'assistant',
  text: done
    ? `Task 35: ${hash(68)}\nROUND: done Every page has the new look.`
    : `Two more tasks are in. The long names wrap now.\n\nTask 21: ${hash(40)}\nTask 22: ${hash(42)}, ${hash(43)}\nROUND: progress Merged tasks 21 and 22`,
  streaming: false,
  at: Date.now(),
});

const NOW: Record<number, string> = { 30: 'Editing memory/view.rs', 33: 'Taking screenshots', 29: 'Done' };

// What a helper did, in its own events.
function work(n: number, since: number) {
  const id = `helper${n}`;
  const live = NOW[n] !== 'Done';
  const step = (key: string, name: string, input: object, after: number) => [
    { id: `${id}-${key}`, kind: 'tool_use', name, input, summary: '', at: since + after, parent: id },
    {
      id: `${id}-${key}r`,
      kind: 'tool_result',
      toolUseId: `${id}-${key}`,
      text: 'ok',
      isError: false,
      at: since + after,
      parent: id,
    },
  ];
  const says = (key: string, text: string, after: number) => ({
    id: `${id}-${key}`,
    kind: 'assistant',
    text,
    streaming: false,
    at: since + after,
    parent: id,
  });
  const agent = {
    id: `${id}-agent`,
    kind: 'agent',
    toolUseId: id,
    description: `Task ${n}: ${TASKS[n - 1]}`,
    subagentType: 'general-purpose',
    model: null,
    background: true,
    prompt: '',
    status: live ? 'running' : 'done',
    startedAt: since,
    endedAt: live ? null : since + 9 * MIN,
    progress: live ? NOW[n] : null,
    usage: null,
    at: since,
  };
  return [
    agent,
    ...Array.from({ length: 14 }, (_, i) =>
      step(`read${i}`, 'Read', { file_path: `/repo/src/part${i}.rs` }, 1000 + i),
    ).flat(),
    says('a1', 'The page lists what reaches new chats first, then what needs your OK.', 2 * MIN),
    ...Array.from({ length: 5 }, (_, i) =>
      step(`edit${i}`, 'Edit', { file_path: `/repo/src/part${i}.rs` }, 3 * MIN + i),
    ).flat(),
    ...Array.from({ length: 3 }, (_, i) =>
      step(`run${i}`, 'Bash', { command: 'cargo test', description: 'Run the tests' }, 4 * MIN + i),
    ).flat(),
    says('a2', 'The list draws. Undo works on a saved memory. Next I check the light theme.', 8 * MIN),
  ];
}

const DEV_SERVER = {
  toolUseId: 'dev',
  label: 'Dev server',
  startedAt: Date.now() - 120 * MIN,
  endedAt: null,
  command: 'bun dev',
  output: 'ready on :3000',
};
const START = Date.now() - 124 * MIN;

// The flow the route answers with, and the messages that bring the window to the state. `chats` is the live list.
export function buildState(state: State, chats: { id: string }[], session: object) {
  const { title = 'New look', events = [], md = spec(22, DOING), run: more = {}, helpers = [], asks } = state;
  const { running = true } = state;
  const run = {
    id: 'b1',
    kind: 'build',
    sessionId: 's1',
    chatId: 'c1',
    title: 'Build: new-look',
    what: 'new-look',
    startedAt: START,
    endedAt: null,
    state: 'running',
    why: '',
    round: 22,
    max: 99,
    nextAt: null,
    rounds: [],
    needsYou: false,
    spec: '.mekk/specs/new-look.md',
    specAt: Date.now(),
    phase: 'task',
    setHelpers: 2,
    progress: '22 of 35',
    task: TASKS[22],
    proofs,
    ...more,
    comments: unsent,
  } as unknown as ChatRun;
  run.waits = specWaits(run);
  const agents: LiveAgent[] = helpers.map((n, i) => ({
    id: `helper${n}`,
    description: `Task ${n}: ${TASKS[n - 1]}`,
    type: 'general-purpose',
    startedAt: Date.now() - 18 * MIN + i,
  }));
  const turn = running ? { startedAt: Date.now() - 6 * MIN, tokens: 1200 } : null;
  const shown = helpers.length ? [29, ...helpers] : [];
  return {
    // No flow before there is a spec, as on the server.
    flow: md ? buildFlow(md, run, agents, Boolean(asks)) : null,
    messages: [
      { type: 'session', session: { ...session, running, turn, shells: [DEV_SERVER] } },
      ...[...events, ...shown.flatMap((n) => work(n, Date.now() - 18 * MIN))].map((event) => ({
        type: 'event',
        event,
      })),
      { type: 'event', event: reply(run.state === 'done') },
      ...[BASH, LONG, QUESTION].filter((p) => p !== asks).map((p) => ({ type: 'resolved', id: p.id })),
      ...(asks ? [{ type: 'pending', request: asks }] : []),
      {
        type: 'live',
        chats: chats.map((c) =>
          c.id === 'c1'
            ? {
                ...c,
                title,
                running,
                pending: asks ? 1 : 0,
                agents: agents.length,
                agentList: agents,
                now: { text: 'Running the tests', at: Date.now() },
                // As the server's list, which leaves out an ended run.
                ...(run.state !== 'done' && { run }),
              }
            : c,
        ),
      },
      { type: 'runs', runs: [run] },
    ],
  };
}

// Your comments on the spec that are not sent. A new state starts without them.
let unsent: SpecComment[] = [];
export const dropComments = () => {
  unsent = [];
};
// Keeps them, or sends them: then it returns your message.
export function takeComments(cmd: { comments?: SpecComment[]; send?: boolean }) {
  unsent = cmd.comments ?? unsent;
  if (!cmd.send || !unsent.length) return null;
  const text = commentsText(unsent, '.mekk/specs/new-look.md');
  dropComments();
  return { id: `comments${Date.now()}`, kind: 'user', text, at: Date.now() };
}

// The state a command from the window leads to, none when it changes nothing.
export function buildAfter(cmd: { type?: string; op?: string }) {
  if (cmd.type === 'run' && unsent.length) return null;
  if (cmd.type === 'permission' || cmd.type === 'answer') return 'working';
  if (cmd.type === 'run') return cmd.op === 'resume' ? 'working' : 'paused';
  return cmd.type === 'interrupt' ? 'paused' : null;
}
