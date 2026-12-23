import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { gitEnv } from '../../../../../testing.js';
import type { AgentDriver, AgentHost, TaskLink } from '../../../agent/types.js';

// A task's agent in the tests: it does what the test tells it, in a real folder.
export class Agent {
  // Messages it was handed and has not read, by their id, as Claude reports them.
  unread = new Set<string>();

  constructor(
    readonly host: AgentHost,
    readonly session: string,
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
  const { host, session } = agent;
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
    read: (id: string) => !agent.unread.has(id),
    send(text: string) {
      const act = given(agent, text);
      setImmediate(() => {
        host.setSession({ sessionId: session });
        void act();
      });
    },
    interrupt: async () => agent.ends(),
    dropInput: () => 0,
    loadHistory: async () => null,
    settled: () => undefined,
    watchHistory: () => undefined,
    kill: () => undefined,
    close: () => undefined,
  } as unknown as AgentDriver;
}
