import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gitEnv } from '../../../../../testing.js';
import type { AgentDriver, AgentHost, RunningTask, StepReport, TaskLink } from '../../../agent/types.js';

export const PNG = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');

// A task's agent in the tests: it does what the test tells it, in a real folder.
export class Agent {
  // Messages it was handed and has not read, by their id, as Claude reports them.
  unread = new Set<string>();
  // Its background commands.
  running: RunningTask[] = [];

  constructor(
    readonly host: AgentHost,
    public session: string,
    readonly cwd: string,
  ) {}

  private get link() {
    return this.host.task as TaskLink;
  }

  git = (...args: string[]) => execFileSync('git', args, { cwd: this.cwd, encoding: 'utf8', env: gitEnv() }).trim();
  write = (name: string, text = name) => writeFileSync(path.join(this.cwd, name), text);
  commit(name: string, text = name) {
    this.write(name, text);
    this.git('add', name);
    this.git('commit', '-q', '-m', `Add ${name}`);
  }
  works = () =>
    this.host.pushEvent({
      id: crypto.randomUUID(),
      kind: 'assistant',
      text: 'Working',
      streaming: false,
      at: Date.now(),
    });
  // The call itself shows in the session before the tool runs, as with a real agent.
  done = () => {
    this.works();
    return this.link.done({ summary: `Did it in ${this.session}`, works: 'You can see it' });
  };
  blocked = () =>
    this.link.blocked({
      question: 'Which colour?',
      answers: [
        { text: 'Red', result: 'It stands out' },
        { text: 'Grey', result: 'It is calm' },
      ],
    });
  get kind() {
    return this.link.kind;
  }
  // Real pictures of a screen: light and dark, saved where the brief says.
  shots(dir: string, id: string) {
    mkdirSync(dir, { recursive: true });
    return (['light', 'dark'] as const).map((theme) => {
      const file = path.join(dir, `${id}-${theme}.png`);
      writeFileSync(file, PNG);
      return { state: 'filled' as const, theme, file };
    });
  }
  // Ends a step with what it is given, else with a result that found nothing.
  handIn(text: string, more: object = {}) {
    this.works();
    const none = { unchecked: [] };
    const dir = / in (\/\S+\/shots\/[\w-]+)/.exec(text)?.[1] ?? '';
    const compared = () =>
      [...text.matchAll(/\(id ([\w-]+),/g)].map(([, id]) => ({ id, pictures: this.shots(dir, id), differences: [] }));
    const report = {
      review: {
        ...none,
        checked: 'A refund pays once.',
        findings: [],
        screens: this.kind === 'review' ? compared() : [],
      },
      recap: { ...none, parts: [], left: [] },
      look: {},
    }[this.kind as StepReport['kind']];
    const said = this.link.step({ kind: this.kind, ...report, ...more } as StepReport);
    this.ends();
    return said;
  }
  plan = (input: Record<string, unknown>) => this.link.plan(input);
  // As /clear does: the next message starts a session without what came before.
  clear() {
    this.session = `${this.session}+`;
    this.host.setSession({ sessionId: this.session });
    this.ends();
  }
  ends = (failed?: { text: string; passing?: string }) =>
    this.host.turnResult({
      id: crypto.randomUUID(),
      ok: !failed,
      isError: Boolean(failed),
      text: failed?.text ?? 'ok',
      passing: failed?.passing,
    });
  async finish() {
    const said = await this.done();
    this.ends();
    return said;
  }
  async doTask(file = `${this.session}.txt`, text = file) {
    this.works();
    this.commit(file, text);
    return this.finish();
  }
}

// given: called with each prompt, and returns what the agent does with it.
export function fakeDriver(agent: Agent, given: (a: Agent, text: string) => () => unknown) {
  const { host } = agent;
  let closed = false;
  return {
    provider: 'claude',
    account: 'main',
    capabilities: {},
    instructionFiles: [],
    unattended: false,
    attached: true,
    accounts: () => [],
    limitHit: () => null,
    start: () => undefined,
    command: () => false,
    setModel: async () => undefined,
    setEffort: async () => undefined,
    runningTasks: () => agent.running,
    read: (id: string) => !agent.unread.has(id),
    send(text: string) {
      const act = given(agent, text);
      setImmediate(() => {
        // The test can be over by now, and its folder gone.
        if (closed) return;
        host.setSession({ sessionId: agent.session });
        void act();
      });
    },
    interrupt: async () => agent.ends(),
    dropInput: () => 0,
    loadHistory: async () => null,
    settled: () => undefined,
    watchHistory: () => undefined,
    kill: () => undefined,
    close: () => {
      closed = true;
    },
  } as unknown as AgentDriver;
}
