// The scripted Claude of a whole build (../engineRun.ts), preloaded in the server and in its agent host in place of the
// SDK's `query`. It works through the tools its session really has, and keeps a transcript as Claude does, so a new host
// finds its sessions again. Every message it gets is a line in agents.jsonl.
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { refunds } from '../../../shared/build/plan/testPlan';
import { asQuery, git, ScriptedClaude } from '../claude';

export const RUN_HOME = 'MEKK_ENGINE_RUN';
export const LOG = 'agents.jsonl';
export type Told = { at: number; pid: number; session: string; cwd: string; text: string; trouble?: string };

// The tasks that still work when the server ends. The last one asks its question before that.
export const AT_ONCE = [1, 2, 3];
export const ASKS = 3;
// The task of the old build that works when the server ends.
export const OLD_CUT = 2;
export const DIFFERENCE = 'The button is wider than drawn';
export const CHECK = 'test -n "$(ls src)" && ! grep -r BROKEN src';

const PNG = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
const THINK_MS = 40;

type Options = { cwd: string; resume?: string; mcpServers?: { agentview?: { instance?: McpServer } } };

class FakeClaude extends ScriptedClaude {
  private client?: Promise<Client>;
  private let: () => void = () => undefined;

  constructor(
    private home: string,
    private options: Options,
  ) {
    super(options.cwd, options.resume ?? randomUUID(), THINK_MS);
  }

  private get transcript() {
    const dir = path.join(this.home, '.claude/projects', this.cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(dir, { recursive: true });
    return path.join(dir, `${this.session}.jsonl`);
  }

  private keep(type: 'user' | 'assistant', message: unknown) {
    const { cwd, session: sessionId } = this;
    const old = existsSync(this.transcript) ? readFileSync(this.transcript, 'utf8').trim().split('\n') : [];
    const parentUuid = old.length ? JSON.parse(old[old.length - 1]).uuid : null;
    const at = { uuid: randomUUID(), parentUuid, timestamp: new Date().toISOString(), isSidechain: false };
    appendFileSync(this.transcript, `${JSON.stringify({ type, message, ...at, cwd, sessionId })}\n`);
  }

  protected override emit(msg: Record<string, unknown>) {
    if (msg.type === 'user' || msg.type === 'assistant') this.keep(msg.type, msg.message);
    super.emit(msg);
  }

  // What a resumed session still knows: the first message it got.
  private get first() {
    const lines = existsSync(this.transcript) ? readFileSync(this.transcript, 'utf8').trim().split('\n') : [];
    const told = lines
      .map((l) => JSON.parse(l))
      .find((l) => l.type === 'user' && typeof l.message.content === 'string');
    return told?.message.content as string | undefined;
  }

  private told(text: string, trouble?: string) {
    const line: Told = { at: Date.now(), pid: process.pid, session: this.session, cwd: this.cwd, text, trouble };
    appendFileSync(path.join(this.home, LOG), `${JSON.stringify(line)}\n`);
  }

  protected override async answer(text: string) {
    if (text === '/clear') return '';
    this.told(text);
    const first = this.first ?? text;
    this.keep('user', { role: 'user', content: text });
    try {
      if (first.startsWith('Build run')) return await this.oldBuild(first);
      const names = await this.tools();
      if (names.includes('task_done')) return await this.task(text, first);
      if (names.includes('review_done')) return await this.review();
      if (names.includes('compare_done')) return await this.compare(text);
      if (names.includes('recap_done')) return await this.recap(text);
      return await this.chat(text);
    } catch (err) {
      this.told(text, String(err));
      return `Failed: ${err}`;
    }
  }

  private connect() {
    this.client ??= (async () => {
      const [mine, theirs] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'fake-claude', version: '1' });
      await this.options.mcpServers?.agentview?.instance?.connect(theirs);
      await client.connect(mine);
      return client;
    })();
    return this.client;
  }

  private async tools() {
    if (!this.options.mcpServers?.agentview?.instance) return [];
    return (await (await this.connect()).listTools()).tools.map((t) => t.name);
  }

  // A call with its result, as the session shows them. The tool has to answer what the fake counts on.
  private async use(name: string, args: Record<string, unknown>, wants: string) {
    const id = randomUUID();
    this.say({ type: 'tool_use', id, name: `mcp__agentview__${name}`, input: args });
    const got = await (await this.connect()).callTool({ name, arguments: args });
    const [{ text }] = got.content as { text: string }[];
    const result = { type: 'tool_result', tool_use_id: id, content: text, is_error: Boolean(got.isError) };
    this.emit({ type: 'user', message: { role: 'user', content: [result] } });
    if (!text.includes(wants)) throw new Error(`${name} answered: ${text}`);
  }

  // Works on until it is stopped, or its host ends.
  private works() {
    return new Promise<string>((ok) => {
      this.let = () => ok('');
    });
  }

  override async interrupt() {
    await super.interrupt();
    this.let();
  }

  private write(rel: string, data: string | Buffer) {
    const file = path.resolve(this.cwd, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, data);
    return file;
  }

  private commit(rel: string, subject: string) {
    git(this.cwd, 'add', rel);
    git(this.cwd, 'commit', '-qm', subject);
    return git(this.cwd, 'rev-parse', '--short', 'HEAD');
  }

  private async chat(text: string) {
    const { slug, choices, ...plan } = refunds();
    const draw = (id: string, what: string) =>
      this.write(
        `.mekk/designs/${slug}/${id}.v1.html`,
        `<html data-state="filled"><meta name="design-without" content="empty, loading, failed"><p>${what}</p></html>`,
      );
    if (text.startsWith('Plan this build')) {
      for (const id of ['order', 'form', 'list']) draw(id, id);
      await this.use('write_plan', { ...plan, slug, choices, check: CHECK }, '12 tasks');
      return 'It builds refunds.';
    }
    const [, question, pick] = /^For "(.+)" I pick "(.+)" instead/.exec(text) ?? [];
    if (!pick) return 'Fine.';
    draw('order', pick);
    const choice = choices.find((c) => c.question === question);
    await this.use('write_plan', { slug, choices: [{ ...choice, pick }] }, 'tasks');
    return 'Changed.';
  }

  private async task(text: string, brief: string) {
    const n = Number(/^Task (\d+) of/.exec(brief)?.[1]);
    const file = `src/task-${n}.ts`;
    if (text === brief && AT_ONCE.includes(n)) {
      this.write(file, 'half a line');
      if (n !== ASKS) return this.works();
      const answers = [
        { answer: '14 days', result: 'Fewer refunds' },
        { answer: '30 days', result: 'As the terms say' },
      ];
      await this.use(
        'task_blocked',
        { question: 'How late can they ask?', example: 'An old order', answers },
        'question',
      );
      return 'I asked.';
    }
    if (text.startsWith('Message from the user') && AT_ONCE.includes(n)) return this.works();
    // Cut off, its own files are still there.
    if (AT_ONCE.includes(n) && !existsSync(path.join(this.cwd, file))) throw new Error(`${file} is gone`);
    this.write(file, `export const task${n} = '${this.session}';\n`);
    this.commit(file, `Add part ${n}`);
    const dir = /as PNG in (\S+) and/.exec(brief)?.[1];
    for (const screen of dir ? (/This task changes (.+?)\. As soon/.exec(brief)?.[1].split(', ') ?? []) : [])
      await this.use('screen_done', { screen, pictures: this.pictures(`${dir}/${n}`, ['filled']) }, 'sees it now');
    await this.use('task_done', { summary: `Built part ${n}.`, works: `Part ${n} works` }, 'Recorded');
    return 'Done.';
  }

  private pictures(base: string, states: string[]) {
    return states.flatMap((state) =>
      ['light', 'dark'].map((theme) => ({ state, theme, file: this.write(`${base}-${state}-${theme}.png`, PNG) })),
    );
  }

  private async review() {
    await this.use('review_done', { checked: 'A refund pays once.', unchecked: [], findings: [] }, 'Recorded');
    return 'Reviewed.';
  }

  // The first look at the order page finds a difference, and the one after it was built again finds none.
  private async compare(text: string) {
    const dir = /Save each as a PNG in (\S+)\.$/m.exec(text)?.[1];
    const first = !existsSync(path.join(this.cwd, 'src/task-13.ts'));
    const screens = [...text.matchAll(/^- .+ \(id ([\w-]+), .+, states (.+)$/gm)].map(([, id, states]) => ({
      id,
      pictures: this.pictures(`${dir}/${id}`, states.split(', ')),
      differences: first && id === 'order' ? [{ state: 'filled', x: 10, y: 20, text: DIFFERENCE }] : [],
    }));
    await this.use('compare_done', { screens }, 'Recorded');
    return 'Compared.';
  }

  private async recap(text: string) {
    const parts = [...text.matchAll(/^- ([\w-]+), .+: \d+ of \d+ tasks done/gm)].map(([, id]) => ({
      id,
      now: `The ${id} works.`,
    }));
    await this.use('recap_done', { parts, left: [], unchecked: ['A real card'] }, 'Recorded');
    return 'Told.';
  }

  // A build of the old loop: one chat that is cleared for each task and ticks the spec itself.
  private async oldBuild(brief: string) {
    const [, n, tasks] = /^Build run, task (\d+) of .*? Read (\S+)\.tasks\/\d+\.md/s.exec(brief) ?? [];
    if (!n) return 'Built.\nROUND: done Built the old parts';
    const file = `part-${n}.txt`;
    if (Number(n) === OLD_CUT && !existsSync(path.join(this.cwd, file))) {
      this.write(file, 'half a line');
      return this.works();
    }
    const spec = path.resolve(this.cwd, `${tasks}.md`);
    if (!readFileSync(spec, 'utf8').includes(`- [ ] Old part ${n}`)) return 'ROUND: nothing It is done already';
    this.write(file, `Old part ${n}\n`);
    const hash = this.commit(file, `Add old part ${n}`);
    writeFileSync(spec, readFileSync(spec, 'utf8').replace(`- [ ] Old part ${n}`, `- [x] Old part ${n}`));
    return `Built.\nTask ${n}: ${hash}\nROUND: done Built old part ${n}`;
  }
}

async function* nobody() {
  // A question without a chat, such as one for a title.
}

const home = process.env[RUN_HOME];
if (home) {
  if (os.homedir() !== home || !path.basename(home).startsWith('mekk-run-'))
    throw new Error(`${os.homedir()} is no home for a test`);
  const sdk = '@anthropic-ai/claude-agent-sdk';
  const real = await import(Bun.resolveSync(sdk, path.join(import.meta.dir, '../../../server/src')));
  const query = ({ prompt, options }: { prompt: string | AsyncIterable<SDKUserMessage>; options: Options }) => {
    const claude = new FakeClaude(home, options);
    if (typeof prompt === 'string') setTimeout(() => claude.close(), THINK_MS);
    return asQuery(claude, typeof prompt === 'string' ? nobody() : prompt);
  };
  Bun.plugin({
    name: 'fake-claude',
    setup: (b) => {
      b.module(sdk, () => ({ exports: { ...real, query }, loader: 'object' }));
    },
  });
}
