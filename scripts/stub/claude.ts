// A scripted Claude for a test build: stands in for the SDK's `query`, so the server's own build code runs against it.
// The main agent does what the brief says (starts the tasks it names, ends its turn, merges each helper that ends and
// starts the next task), and each helper works for a set time in a worktree of its own and commits there.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

type Helper = { n: number; id: string; timer: ReturnType<typeof setTimeout>; dir: string };
type Out = Record<string, unknown>;
type Write = (rel: string, data: string | Buffer) => void;
type Mark = { at: number; what: string; task?: number };

// seconds: how long the helper of each task works. marks: what happened, in order.
// lists: what it writes as screens.json, one per time it is asked. draws: what each drawing turn does, by default the
// versions it is asked for or a change to the one your message is about; false draws nothing, 'new' a redesign.
// screens: the "Screens:" line of the spec it writes, check: what it answers the final check with, else the spec skips it.
// compares: what it finds in each turn of Compare, by screen; '' writes no compare.json. It builds its tasks itself.
export type Script = {
  spec: string;
  seconds: Record<number, number>;
  marks: Mark[];
  thinkMs?: number;
  design?: {
    slug: string;
    lists: string[];
    draws?: (boolean | 'new')[];
    screens: string;
    briefs: string[];
    check?: string;
    compares?: ('' | Record<string, { differences?: object[]; problem?: string }>)[];
  };
};

const PNG = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');

// The CLI thinks this long before a turn's first output, and ignores an interrupt until then.
const THINK_MS = 300;

export function git(cwd: string, ...args: string[]) {
  const run = Bun.spawnSync(['git', '-c', 'user.name=Stub', '-c', 'user.email=stub@example.com', ...args], { cwd });
  if (run.exitCode) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`);
  return run.stdout.toString().trim();
}

// What every scripted Claude does: it takes the messages, runs its turns one after the other and can be stopped.
export abstract class ScriptedClaude {
  private out: Out[] = [];
  private wake: (() => void) | null = null;
  protected closed = false;
  // Turns run one after the other: a helper that ends during a turn is told after it.
  protected turns = Promise.resolve();
  private speaking = false;
  protected cut = false;

  constructor(
    protected cwd: string,
    protected session: string,
    private thinkMs = THINK_MS,
  ) {}

  protected abstract answer(text: string): string | Promise<string>;
  protected mark(_what: string, _task?: number) {
    // Only a script that keeps marks has use for them.
  }

  async read(prompt: AsyncIterable<SDKUserMessage>) {
    for await (const msg of prompt) {
      if (this.closed) return;
      const text = String(msg.message.content);
      const report = (state: string) => this.emit({ type: 'command_lifecycle', command_uuid: msg.uuid, state });
      report('queued');
      this.turn(text, () => {
        report('started');
        return this.answer(text);
      });
    }
  }

  protected emit(msg: Out) {
    if (this.closed) return;
    this.out.push({ session_id: this.session, uuid: randomUUID(), parent_tool_use_id: null, ...msg });
    this.wake?.();
  }

  private think() {
    return new Promise((r) => setTimeout(r, this.thinkMs));
  }

  protected turn(why: string, work: () => string | Promise<string>) {
    this.turns = this.turns.then(async () => {
      if (this.closed) return;
      const clear = why === '/clear';
      this.mark(`turn starts: ${why.split('\n')[0].slice(0, 60)}`);
      this.cut = false;
      if (clear) this.session = randomUUID();
      const init = { subtype: 'init', model: 'stub', permissionMode: 'auto', apiKeySource: 'none' };
      this.emit({ type: 'system', ...init, mcp_servers: [], tools: [] });
      await this.think();
      this.speaking = true;
      if (!clear) this.say({ type: 'text', text: 'On it.' });
      // Room for an interrupt between the first output and the work.
      await this.think();
      if (this.closed) return;
      const reply = this.cut ? '' : await work();
      this.speaking = false;
      this.mark(this.cut ? 'turn cut' : 'turn ends');
      const end = this.cut
        ? { subtype: 'error_during_execution', is_error: true, errors: [] }
        : { subtype: 'success', is_error: false, result: reply };
      this.emit({ type: 'result', ...end, usage: {} });
    });
  }

  protected say(block: Out) {
    this.emit({ type: 'assistant', message: { model: 'stub', content: [block], usage: {} } });
  }

  async *messages() {
    while (!this.closed) {
      const msg = this.out.shift();
      if (msg) yield msg;
      else await new Promise<void>((r) => (this.wake = r));
    }
  }

  async interrupt() {
    this.mark(this.speaking ? 'interrupt' : 'interrupt, ignored: no output yet');
    if (this.speaking) this.cut = true;
  }

  async stopTask(id: string) {
    throw new Error(`No task ${id}`);
  }

  close() {
    this.closed = true;
    this.wake?.();
  }
}

class StubClaude extends ScriptedClaude {
  private helpers = new Map<string, Helper>();
  private started = new Set<number>();
  private room = 0;
  private changes = 0;

  constructor(
    private script: Script,
    cwd: string,
    session: string,
  ) {
    super(cwd, session, script.thinkMs);
  }

  protected override mark(what: string, task?: number) {
    this.script.marks.push({ at: Date.now(), what, ...(task && { task }) });
  }

  // Text the chat shows: the server takes it from the stream, not from the whole message.
  private stream(text: string) {
    const event = (e: Out) => this.emit({ type: 'stream_event', event: { index: 0, ...e } });
    event({ type: 'message_start', message: { id: randomUUID() } });
    event({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
    event({ type: 'content_block_stop' });
  }

  private bash(command: string) {
    const id = randomUUID();
    this.say({ type: 'tool_use', id, name: 'Bash', input: { command } });
    const run = Bun.spawnSync(['sh', '-c', command], { cwd: this.cwd });
    const text = `${run.stdout.toString()}${run.stderr.toString()}`.trim();
    const content = [{ type: 'tool_result', tool_use_id: id, content: text, is_error: run.exitCode !== 0 }];
    this.emit({ type: 'user', message: { role: 'user', content } });
    if (run.exitCode) throw new Error(`${command}: ${text}`);
  }

  // The turns before the tasks: the list of screens, the versions of a design and the spec, each written as its brief asks.
  private plan(text: string, design: NonNullable<Script['design']>) {
    if (text !== '/clear') design.briefs.push(text);
    const write = (rel: string, content: string | Buffer) => {
      const file = path.join(this.cwd, rel);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
    };
    if (text.startsWith('Build run, design step')) return this.draw(text, design, write);
    if (text.includes('First list the screens')) {
      const list = design.lists.shift();
      if (list !== undefined) write(`.mekk/designs/${design.slug}/screens.json`, list);
      if (!text.includes('Write a spec for') || !list || /"(?:new|layout)"/.test(list))
        return 'Listed.\nROUND: progress Listed the screens';
    }
    if (!text.includes('Write a spec for')) return this.carryOut(text, design, write);
    const check = design.check ? 'review' : 'skip';
    write(
      this.script.spec,
      `# Plan\nFinal check: ${check}\n\n## Tasks\n- [ ] Build it\n  Screens: ${design.screens}\n`,
    );
    return 'Written.\nROUND: done Wrote the spec';
  }

  // A redesign gets a file of its own, and a change goes in the file your message is about.
  private draw(text: string, design: NonNullable<Script['design']>, write: Write) {
    const does = design.draws?.shift();
    if (does === false) return 'It is the list on the left.\nROUND: progress Answered';
    const lines = text.matchAll(/^- (\S+\.v\d+\.html):(?:.* redesign goes in (\S+\.html)\.)?/gm);
    for (const [, asked, redesign] of lines) {
      const file = does === 'new' ? (redesign ?? asked) : asked;
      const summary = redesign && file === asked ? `Change ${++this.changes}` : `Drawn as ${path.basename(file)}`;
      write(file, `<html><head><meta name="design-summary" content="${summary}"></head></html>`);
    }
    return 'Drawn.\nROUND: progress Drew a version';
  }

  // The turns after the spec: its tasks, the final check and Compare.
  private carryOut(text: string, design: NonNullable<Script['design']>, write: Write) {
    if (text.startsWith('Build run, task')) {
      const spec = readFileSync(path.join(this.cwd, this.script.spec), 'utf8');
      write(this.script.spec, spec.replace('- [ ]', '- [x]'));
      return 'Built.\nROUND: done Built it';
    }
    if (text.includes('This is the final check')) {
      this.stream(design.check ?? '');
      return 'ROUND: done Checked';
    }
    if (text.startsWith('Build run: the screens are built') || text.startsWith('The comparison cannot be used'))
      return this.compare(text, design, write);
    return 'Nothing to do.\nROUND: nothing Nothing to do';
  }

  // A picture of each state in both themes, but none of a screen that has a problem.
  private compare(text: string, design: NonNullable<Script['design']>, write: Write) {
    const found = design.compares?.shift() ?? {};
    if (found === '') return 'Looked.\nROUND: done Looked';
    const dir = `.mekk/designs/${design.slug}`;
    const screens = [...text.matchAll(/^- .+ \(id ([\w-]+), .+, states (.+)$/gm)].map(([, id, states]) => {
      const { differences = [], problem } = found[id] ?? {};
      const shots = states.split(', ').flatMap((state) => ['light', 'dark'].map((theme) => ({ state, theme })));
      const pictures = problem ? [] : shots.map((s) => ({ ...s, file: `${id}.${s.state}.${s.theme}.png` }));
      for (const p of pictures) write(`${dir}/built/${p.file}`, PNG);
      return { id, pictures, differences, problem };
    });
    write(`${dir}/compare.json`, JSON.stringify({ screens }));
    return 'Compared.\nROUND: done Compared the screens';
  }

  protected override answer(text: string) {
    if (this.script.design) return this.plan(text, this.script.design);
    const first = /Start now: ((?:task \d+(?:, )?)+)\./.exec(text)?.[1];
    if (!first) return 'Nothing to do.\nROUND: nothing Nothing to do';
    this.room = Number(/keep up to (\d+) helper/.exec(text)?.[1] ?? 0);
    for (const [, n] of first.matchAll(/task (\d+)/g)) this.start(Number(n));
    return 'Helpers are at work.\nROUND: progress Started the first helpers';
  }

  private start(n: number) {
    const id = randomUUID();
    const dir = path.join(path.dirname(this.cwd), `worktree-${n}-${id}`);
    git(this.cwd, 'worktree', 'add', '-q', '--detach', dir);
    this.started.add(n);
    const description = `Task ${n}: part ${n}`;
    this.say({ type: 'tool_use', id, name: 'Agent', input: { description, run_in_background: true } });
    const task = { task_id: id, tool_use_id: id, description, is_backgrounded: true };
    this.emit({ type: 'system', subtype: 'task_started', ...task });
    this.mark('helper starts', n);
    const timer = setTimeout(() => this.finish(id), this.script.seconds[n] * 1000);
    this.helpers.set(id, { n, id, timer, dir });
  }

  private finish(id: string) {
    const h = this.helpers.get(id);
    if (!h || this.closed) return;
    writeFileSync(path.join(h.dir, `part${h.n}.txt`), `Part ${h.n}\n`);
    git(h.dir, 'add', '-A');
    git(h.dir, 'commit', '-qm', `Add part ${h.n}`);
    this.ended(h, 'completed');
  }

  // Claude starts a turn by itself for a helper that ended, also for one that was stopped.
  private ended(h: Helper, status: 'completed' | 'stopped') {
    clearTimeout(h.timer);
    this.helpers.delete(h.id);
    this.mark(status === 'completed' ? 'helper ends' : 'helper stopped', h.n);
    const note = { subtype: 'task_notification', task_id: h.id, tool_use_id: h.id, status, summary: '' };
    this.turns = this.turns.then(() => this.emit({ type: 'system', ...note }));
    this.turn(`helper of task ${h.n} ${status}`, () => (status === 'completed' ? this.merge(h) : this.next()));
  }

  private merge({ n, dir }: Helper) {
    this.bash(`git -c user.name=Stub -c user.email=stub@example.com cherry-pick ${git(dir, 'rev-parse', 'HEAD')}`);
    const hash = git(this.cwd, 'rev-parse', '--short', 'HEAD');
    const file = path.join(this.cwd, this.script.spec);
    let box = 0;
    const ticked = readFileSync(file, 'utf8').replace(/^- \[[ x]\]/gm, (b) => (++box === n ? '- [x]' : b));
    writeFileSync(file, ticked);
    this.mark('merged', n);
    return this.next(`Task ${n}: ${hash}\n`);
  }

  // A free helper takes the next open task, as the brief asks.
  private next(done = '') {
    const spec = readFileSync(path.join(this.cwd, this.script.spec), 'utf8');
    [...spec.matchAll(/^- \[([ x])\]/gm)].forEach(([, box], i) => {
      if (box === ' ' && !this.started.has(i + 1) && this.helpers.size < this.room) this.start(i + 1);
    });
    return `${done}ROUND: ${this.helpers.size ? 'progress Merged a part' : 'done Merged the last part'}`;
  }

  override async stopTask(id: string) {
    const h = this.helpers.get(id);
    if (!h) throw new Error(`No task ${id}`);
    this.ended(h, 'stopped');
  }

  override close() {
    for (const h of this.helpers.values()) clearTimeout(h.timer);
    super.close();
  }
}

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

type Asked = { prompt: AsyncIterable<SDKUserMessage>; options: { cwd: string; resume?: string } };

export function stubQuery(script: Script, { prompt, options }: Asked) {
  return asQuery(new StubClaude(script, options.cwd, options.resume ?? randomUUID()), prompt);
}

// The parts of the SDK's Query that the server calls.
export function asQuery(claude: ScriptedClaude, prompt: AsyncIterable<SDKUserMessage>) {
  void claude.read(prompt);
  const nothing = async () => undefined;
  return Object.assign(claude.messages(), {
    interrupt: () => claude.interrupt(),
    stopTask: (id: string) => claude.stopTask(id),
    close: () => claude.close(),
    supportedModels: async () => [],
    supportedCommands: async () => [],
    setModel: nothing,
    setPermissionMode: nothing,
    applyFlagSettings: nothing,
    mcpServerStatus: async () => [],
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => ({
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: 20, resets_at: inHours(3) },
        seven_day: { utilization: 10, resets_at: inHours(72) },
      },
    }),
  });
}
