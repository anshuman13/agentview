// A chat of the stub that answers a prompt as the server does (session/prompts.ts, messageQueue.ts, turn.ts): a few steps,
// a streamed reply, then done. A message sent meanwhile waits for the next step. In Plan mode it looks around and asks with a
// plan first, of three lines when the prompt has the word `short`; Keep planning brings a changed one. In Default mode it asks
// before each of `command`, `edit` (of 60 lines with `long`) and `new file` that the prompt names, until Always allow. For
// `three files` it asks once to edit one, make one and delete one, as Codex does; with `long` that edit has the 60 lines.
import { askQuestion } from '../../shared/chat/ask';
import type {
  ChatEvent,
  ClientMessage,
  PendingPermission,
  ServerMessage,
  ServerState,
  SessionUpdate,
} from '../../shared/protocol';

type UserEvent = Extract<ChatEvent, { kind: 'user' }>;
// `tell` sends to the window while it shows this chat, `listed` sends the chat list again.
type Wire = { tell: (m: ServerMessage) => void; listed: () => void };

const STEPS: [tool: string, input: Record<string, unknown>, output: string][] = [
  ['Read', { file_path: '/repo/src/login.ts' }, 'export const ttl = 0;'],
  ['Grep', { pattern: 'ttl', path: '/repo/src' }, 'src/login.ts'],
  ['Bash', { command: 'bun test login', description: 'Run the login tests' }, '4 pass, 0 fail'],
];
const WORDS = 'The session now lasts one day, and the four login tests pass. I left the rest of the file as it was.';
const STOP_MS = 300;

type Ask = { tool: string; title: string; input: Record<string, unknown>; output: string };
// Goes on with the turn. changes: whether it changes files without asking after a plan.
type Answered = (allow: boolean, note?: string, changes?: boolean) => string;
const COMMAND: Ask = {
  tool: 'Bash',
  title: 'Clear the old sessions and run the login tests',
  input: {
    command: 'rm -rf .cache/sessions && bun test login',
    description: 'Clear the old sessions and run the login tests',
  },
  output: '4 pass, 0 fail',
};
const EDIT: Ask = {
  tool: 'Edit',
  title: 'Edit login.ts',
  input: {
    file_path: '/repo/src/login.ts',
    old_string: "import { sign } from './sign';\n\nexport const ttl = 0;",
    new_string: "import { sign } from './sign';\n\n// One day, in seconds.\nexport const ttl = 86_400;",
  },
  output: 'The file has been updated.',
};
const routes = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i + 1)).join('\n');
const LONG_EDIT: Ask = {
  ...EDIT,
  title: 'Edit routes.ts',
  input: {
    file_path: '/repo/src/routes.ts',
    old_string: `export const routes = [\n${routes(28, (i) => `  { path: '/page/${i}', open: true },`)}\n];`,
    new_string: `export const routes = [\n${routes(28, (i) => `  { path: '/page/${i}', open: ${i % 7 === 0}, session: 'day' },`)}\n];`,
  },
};
const NEW_FILE: Ask = {
  tool: 'Write',
  title: 'Write session.test.ts',
  input: {
    file_path: '/repo/src/session.test.ts',
    content: `import { expect, test } from 'bun:test';
import { open, read } from './session';

test('a session that has run out is refused', () => {
  const id = open({ ttl: 0 });
  expect(read(id)).toBeNull();
});

test('a session lasts one day', () => {
  const id = open({ ttl: 86_400 });
  expect(read(id)?.left).toBeGreaterThan(86_000);
});
`,
  },
  output: 'The file has been created.',
};
// The input is what the server makes of Codex's changes (server/src/agent/codex/approvals.ts, askFor).
const threeFiles = (edit: Ask): Ask => ({
  tool: 'MultiEdit',
  title: 'Edit 3 files',
  input: {
    file_path: edit.input.file_path,
    edits: [
      edit.input,
      {
        file_path: '/repo/src/config.ts',
        old_string: '',
        new_string: '// How long a session lasts, in seconds.\nexport const ttl = 86_400;\nexport const HOUR = 3_600;',
        kind: 'add',
      },
      {
        file_path: '/repo/src/legacy/cookies.ts',
        old_string:
          "import { sign } from '../sign';\n\nexport function cookie(id: string) {\n  return 'session=' + sign(id);\n}",
        new_string: '',
        kind: 'delete',
      },
    ],
  },
  output: 'The files have been updated.',
});
function asksOf(text: string): Ask[] {
  const has = (word: RegExp) => word.test(text);
  if (has(/\bthree files\b/i)) return [threeFiles(has(/\blong\b/i) ? LONG_EDIT : EDIT)];
  return [
    ...(has(/\bcommand\b/i) ? [COMMAND] : []),
    ...(has(/\bedit\b/i) ? [has(/\blong\b/i) ? LONG_EDIT : EDIT] : []),
    ...(has(/\bnew file\b/i) ? [NEW_FILE] : []),
  ];
}
// The steps before a plan only read.
const READS = 2;
const SHORT_PLAN = `1. Set \`ttl\` in \`src/login.ts\` to one day.
2. Add a test for a session that has run out.
3. Run the login tests.`;
const PLAN = `# Keep people signed in for a day

A session ends at once today, because \`ttl\` is 0. This plan gives it one day, renews it while it is used, and signs out
everywhere when the password changes.

## What is there now

- \`src/login.ts\` makes the session and sets the cookie
- \`src/session.ts\` reads it back on each request
- \`src/password.ts\` changes the password and leaves the sessions alone
- No test covers a session that has run out

## Steps

1. Give \`ttl\` one day and move it to \`src/config.ts\`
2. Store when each session ends, beside its id
3. Renew a session that is used in its last hour
4. End all sessions of a person when the password changes
5. Clear old sessions once a day

### The new check

\`\`\`ts
export function alive(session: Session, now = Date.now()) {
  if (session.endsAt <= now) return false;
  if (session.endsAt - now < HOUR) renew(session, now + ttl);
  return true;
}
\`\`\`

A session without an end was made before this change. It counts as ended, so everybody signs in once more.

## Files

| File | Change | Lines |
| --- | --- | --- |
| \`src/config.ts\` | \`ttl\` and \`HOUR\` | 4 |
| \`src/login.ts\` | Store the end | 6 |
| \`src/session.ts\` | The new check | 18 |
| \`src/password.ts\` | End the sessions | 5 |
| \`test/login.test.ts\` | Four new tests | 60 |

## Tests

- A new session lasts one day
- One used in its last hour is renewed
- One past its end is refused
- A new password ends the other sessions

## Risks

- Everybody is signed out once, on the day this ships
- A clock that is wrong by hours ends sessions early

## Left out

A "Remember me" box and a list of open sessions. Both can come later without another change to the table.`;
// The plan after Keep planning, with what was asked for at its top.
const changed = (plan: string, note: string) =>
  plan === SHORT_PLAN
    ? `${plan}\n\nChanged: ${note}`
    : PLAN.replace('\n\n', () => `, second version\n\n**Changed:** ${note}\n\n`).replace(
        '5. Clear old sessions once a day',
        '5. Clear old sessions once an hour\n6. Say in the release notes that everybody signs in again',
      );

// How long a step takes. A long one keeps the chat at work for a picture.
let pace = 1500;
export const paceMs = () => pace;
export function setPace(ms: number) {
  if (!(ms >= 10 && ms <= 600_000)) return false;
  pace = ms;
  return true;
}

export class Talk {
  title = '';
  private n = 0;
  private timer: Timer | undefined;
  private again: Timer | undefined;
  // Handed to the agent and not read, waiting for a turn of their own, and the ones Stop holds back.
  private handed: UserEvent[] = [];
  private queued: UserEvent[] = [];
  private removed = new Map<string, UserEvent>();
  private held: { ids: Set<string>; followed: boolean } | null = null;
  private openStep: string | null = null;
  // The request that waits for an answer, and what comes after it.
  private asked: { request: PendingPermission; then: Answered } | null = null;
  // What this turn still asks for, and the tools that were allowed for good.
  private asks: Ask[] = [];
  private always = new Set<string>();
  private reply: Extract<ChatEvent, { kind: 'assistant' }> | null = null;

  constructor(
    readonly state: ServerState,
    private wire: Wire,
  ) {}

  get id() {
    return this.state.session.id;
  }
  get running() {
    return this.state.session.running;
  }

  // False when the command is not one of a chat's own.
  take(msg: ClientMessage): boolean {
    switch (msg.type) {
      case 'prompt':
        this.prompt(msg.text, msg.id);
        return true;
      case 'queue':
        this.queueNext(msg.text, msg.id);
        return true;
      case 'steer':
        this.steer(msg.text, msg.id);
        return true;
      case 'send_now':
        this.sendNow(msg.id);
        return true;
      case 'unqueue':
        this.unqueue(msg.id);
        return true;
      case 'unqueue_all':
        for (const id of msg.ids) this.unqueue(id);
        return true;
      case 'requeue':
        this.requeue(msg.ids);
        return true;
      case 'change_queued':
        this.change(msg.id, msg.text);
        return true;
      case 'interrupt':
        this.stop();
        return true;
      case 'permission':
        this.answer(msg.id, msg.allow, msg.note?.trim(), msg.always, msg.changes);
        return true;
      case 'later':
        this.putOff(msg.id, msg.until);
        return true;
      case 'set_model':
        this.session({ model: msg.model });
        return true;
      case 'set_effort':
        this.session({ effort: msg.effort as SessionUpdate['effort'] });
        return true;
      case 'set_permission_mode':
        this.session({ permissionMode: msg.mode });
        return true;
      case 'set_review':
        this.session({ review: msg.on });
        return true;
      case 'set_output_style':
        this.session({ outputStyle: msg.style });
        return true;
      default:
        return false;
    }
  }

  private session(patch: Partial<SessionUpdate>) {
    Object.assign(this.state.session, patch);
    const { commands: _, mcp: __, ...session } = this.state.session;
    this.wire.tell({ type: 'session', session });
  }
  private event(event: ChatEvent) {
    const at = this.state.events.findIndex((e) => e.id === event.id);
    if (at < 0) this.state.events.push(event);
    else this.state.events[at] = event;
    this.wire.tell({ type: 'event', event: { ...event } });
  }
  private init() {
    this.wire.tell({ type: 'init', state: this.state });
  }
  private known(id: string) {
    return this.state.events.some((e) => e.id === id);
  }
  private next(kind: string) {
    return `${this.id}-${kind}${++this.n}`;
  }

  private prompt(text: string, id = this.next('u')) {
    if (this.known(id)) return;
    if (this.held) this.held.followed = true;
    if (this.running) return this.wait(this.queued, text, id);
    this.event({ id, kind: 'user', text, at: Date.now() });
    this.start(text);
  }
  private queueNext(text: string, id = this.next('u')) {
    if (this.known(id)) return;
    if (!this.running || this.state.session.stopping || text.startsWith('/')) return this.prompt(text, id);
    if (this.held) this.held.followed = true;
    this.wait(this.handed, text, id, true);
  }
  private wait(list: UserEvent[], text: string, id: string, midTurn = false) {
    const ev: UserEvent = { id, kind: 'user', text, at: Date.now(), queued: true, removable: true };
    if (midTurn) ev.midTurn = true;
    list.push(ev);
    this.event(ev);
  }
  private steer(text: string, id = this.next('u')) {
    if (this.known(id)) return;
    if (this.held) this.held.followed = true;
    const ev: UserEvent = { id, kind: 'user', text, at: Date.now(), stopping: this.running };
    this.event(ev);
    if (!this.running) return this.start(text);
    this.read();
    this.halt();
    this.later(STOP_MS, () => {
      this.event({ ...ev, stopping: false });
      this.start(text);
    });
  }
  private sendNow(id: string) {
    const ev = this.drop(id);
    if (!ev) return;
    this.init();
    this.steer(ev.text);
  }
  private unqueue(id: string) {
    const gone = this.drop(id);
    if (gone) {
      this.removed.set(id, gone);
      return this.init();
    }
    const ev = this.state.events.find((e) => e.id === id);
    if (ev?.kind === 'user') this.event({ ...ev, alreadyRead: true });
  }
  // Undo: they wait again in the order they were written, for Send now when the chat rests.
  private requeue(ids: string[]) {
    const back = ids.flatMap((id) => this.removed.get(id) ?? []);
    for (const ev of back) this.removed.delete(ev.id);
    const waiting = [...this.queued, ...this.handed, ...back].sort((a, b) => a.at - b.at);
    this.state.events = [...this.state.events.filter((e) => !waiting.some((w) => w.id === e.id)), ...waiting];
    this.queued = [...this.queued, ...back].sort((a, b) => a.at - b.at);
    if (!this.running) this.hold(true);
    this.init();
  }
  private change(id: string, text: string) {
    const ev = [...this.queued, ...this.handed].find((e) => e.id === id);
    if (ev) return this.event(Object.assign(ev, { text }));
    const read = this.state.events.find((e) => e.id === id);
    if (read?.kind === 'user') this.event({ ...read, alreadyRead: true });
  }
  // Takes a waiting message out of the chat.
  private drop(id: string) {
    const ev = [...this.queued, ...this.handed].find((e) => e.id === id);
    if (!ev) return undefined;
    this.queued = this.queued.filter((e) => e !== ev);
    this.handed = this.handed.filter((e) => e !== ev);
    this.state.events = this.state.events.filter((e) => e.id !== id);
    if (!this.queued.some((e) => this.held?.ids.has(e.id))) this.hold(false);
    return ev;
  }

  private stop() {
    if (!this.running || this.state.session.stopping) return;
    for (const { midTurn: _, ...ev } of this.handed.splice(0)) {
      this.queued.push(ev);
      this.event(ev);
    }
    this.hold(true);
    this.session({ stopping: true });
    this.later(STOP_MS, () => {
      this.halt(true);
      this.idle();
    });
  }
  private hold(on: boolean) {
    this.held = on && this.queued.length ? { ids: new Set(this.queued.map((e) => e.id)), followed: false } : null;
    if (Boolean(this.state.session.queueHeld) !== Boolean(this.held))
      this.session({ queueHeld: this.held ? { until: null } : null });
  }

  private later(ms: number, then: () => void) {
    clearTimeout(this.timer);
    this.timer = setTimeout(then, ms);
  }
  // The agent read what it was handed.
  private read() {
    for (const ev of this.handed.splice(0)) this.event({ ...ev, queued: false });
  }
  private start(text: string) {
    this.title ||= text.split('\n')[0]?.slice(0, 80) ?? '';
    this.state.status = 'Working';
    const sessionId = this.state.session.sessionId ?? `s-${this.id}`;
    this.session({ sessionId, running: true, stopping: false, turn: { startedAt: Date.now(), tokens: 0 } });
    this.wire.tell({ type: 'status', text: 'Working' });
    this.wire.listed();
    const mode = this.state.session.permissionMode;
    const plan = /\bshort\b/i.test(text) ? SHORT_PLAN : PLAN;
    this.asks = mode === 'default' ? asksOf(text) : [];
    this.later(pace / 2, () => this.step(0, mode === 'plan' ? plan : undefined));
  }
  // It asks once it has read.
  private step(i: number, plan?: string) {
    if (plan && i === READS) return this.propose(plan);
    const ask = i === READS ? this.asks.shift() : undefined;
    if (ask) return this.request(ask);
    const step = STEPS[i];
    if (!step) return this.say();
    const [name, input, text] = step;
    const id = this.next('t');
    this.openStep = id;
    this.event({ id, kind: 'tool_use', name, input, summary: '', at: Date.now() });
    this.later(pace, () => {
      this.openStep = null;
      this.event({ id: `${id}r`, kind: 'tool_result', toolUseId: id, text, isError: false, at: Date.now() });
      this.read();
      this.step(i + 1, plan);
    });
  }
  private propose(plan: string) {
    const title = 'Start with this plan?';
    this.ask('ExitPlanMode', title, { plan }, false, (allow, note, changes) => {
      if (allow) {
        this.session({ permissionMode: changes ? 'acceptEdits' : 'default' });
        this.later(pace / 2, () => this.step(READS));
      } else this.later(pace, () => this.propose(changed(plan, note || 'smaller steps')));
      return 'User has approved your plan. You can now start coding.';
    });
  }
  private request({ tool, title, input, output }: Ask) {
    const go = () => this.later(pace, () => this.step(READS));
    if (!this.always.has(tool))
      return this.ask(tool, title, input, true, () => {
        go();
        return output;
      });
    const id = this.next('t');
    this.event({ id, kind: 'tool_use', name: tool, input, summary: '', at: Date.now() });
    this.event({ id: `${id}r`, kind: 'tool_result', toolUseId: id, text: output, isError: false, at: Date.now() });
    go();
  }
  // `then` goes on with the turn and gives the result of an allowed step.
  private ask(
    toolName: string,
    title: string,
    input: Record<string, unknown>,
    canAlwaysAllow: boolean,
    then: Answered,
  ) {
    const id = this.next('p');
    this.openStep = id;
    this.event({ id, kind: 'tool_use', name: toolName, input, summary: '', at: Date.now() });
    const words = toolName === 'ExitPlanMode' ? { title } : { title: askQuestion(input), detail: title };
    const request: PendingPermission = {
      id: `${id}q`,
      kind: 'permission',
      toolName,
      ...words,
      input,
      canAlwaysAllow,
      changes: toolName === 'ExitPlanMode' ? false : undefined,
    };
    this.asked = { request, then };
    this.state.pending = [request];
    this.wire.tell({ type: 'pending', request });
    this.wire.listed();
  }
  // It asks again by itself, as the server's timer does (server/src/host/main.ts).
  private putOff(id: string, until?: number) {
    if (this.asked?.request.id !== id) return;
    const request = { ...this.asked.request, until };
    this.asked.request = request;
    this.state.pending = [request];
    this.wire.tell({ type: 'pending', request });
    this.wire.listed();
    clearTimeout(this.again);
    if (until) this.again = setTimeout(() => this.putOff(id), until - Date.now());
  }
  private settle() {
    clearTimeout(this.again);
    const asked = this.asked;
    if (!asked) return;
    this.asked = null;
    this.state.pending = [];
    this.wire.tell({ type: 'resolved', id: asked.request.id });
    this.wire.listed();
  }
  // The texts of a refusal are the server's (session/approvals.ts).
  private answer(id: string, allow: boolean, note?: string, always?: boolean, changes?: boolean) {
    const step = this.openStep;
    if (!step || this.asked?.request.id !== id || this.state.session.stopping) return;
    const { request, then } = this.asked;
    if (allow && always) this.always.add(request.toolName);
    this.settle();
    this.openStep = null;
    const refused = note ? `The user declined this and wrote: ${note}` : 'User denied this action in the Mekk UI.';
    const done = then(allow, note, changes);
    const text = allow ? done : refused;
    this.event({ id: `${step}r`, kind: 'tool_result', toolUseId: step, text, isError: !allow, at: Date.now() });
    this.read();
  }
  private say() {
    const parts = WORDS.split(/(?<= )/);
    const reply = { id: this.next('a'), kind: 'assistant' as const, text: '', streaming: true, at: Date.now() };
    this.reply = reply;
    this.event(reply);
    const add = (i: number) => {
      const text = parts[i];
      if (text === undefined) return this.done();
      this.wire.tell({ type: 'append', id: reply.id, offset: reply.text.length, text });
      reply.text += text;
      this.later(pace / parts.length, () => add(i + 1));
    };
    add(0);
  }
  private result(text: string, stopped = false) {
    if (this.reply) this.event({ ...this.reply, streaming: false });
    this.reply = null;
    const end = { text, costUsd: 0.02, isError: false, at: Date.now(), ...(stopped && { stopped }) };
    this.event({ id: this.next('r'), kind: 'result', ...end });
  }
  // The turn ended on purpose, by Stop or for a newer message, with its step or reply cut off.
  private halt(byYou = false) {
    this.settle();
    const id = this.openStep;
    this.openStep = null;
    const cut = { text: 'Stopped', isError: true, stopped: true, at: Date.now() };
    if (id) this.event({ id: `${id}r`, kind: 'tool_result', toolUseId: id, ...cut });
    this.result('', byYou);
  }
  private done() {
    const more = this.handed.at(-1);
    this.read();
    this.result(WORDS);
    // Handed too late for a step, so the agent answers it in a turn of its own.
    if (more) return this.start(more.text);
    if (this.held?.followed && this.queued.every((e) => this.held?.ids.has(e.id))) this.hold(false);
    this.idle();
  }
  private idle() {
    const ev = this.queued.find((e) => !this.held?.ids.has(e.id));
    if (ev) {
      this.queued = this.queued.filter((e) => e !== ev);
      const sent = { ...ev, queued: false, at: Date.now() };
      const moved = new Set([ev, ...this.queued].map((e) => e.id));
      this.state.events = [...this.state.events.filter((e) => !moved.has(e.id)), sent, ...this.queued];
      this.init();
      return this.start(ev.text);
    }
    this.state.status = 'Idle';
    this.session({ running: false, stopping: false, turn: null });
    this.wire.tell({ type: 'status', text: 'Idle' });
    this.wire.listed();
  }
}
