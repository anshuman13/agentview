import type { Account, AgentRuntime, Effort, Provider } from '../../../../../shared/protocol.js';
import { errText } from '../../../../../shared/util.js';
import { log } from '../../../log.js';
import type { TaskLink } from '../../../agent/types.js';
import type { AgentSession } from '../../session.js';
import { after } from '../../wakeups.js';
import { headOf, since } from '../proof.js';
import { resumeBrief, taskBrief } from './brief.js';
import { step } from './engine.js';
import { saveTask } from './record.js';
import { TaskAgent, type Sent } from './taskAgent.js';
import type { Build, BuildEvent, Command, Say } from './types.js';

export type EngineBuild = {
  id: string;
  // The folder it builds in, and its spec from there.
  cwd: string;
  spec: string;
  provider: Provider;
  runtime: AgentRuntime;
  account?: Account;
  model?: string;
  effort?: Effort;
  // The commit each task started from, so its own can be told apart. Empty where there is none.
  bases: Record<number, string>;
  build: Build;
};

type Result = { ok: boolean; detail: string };

export type RunnerDeps = {
  write(b: EngineBuild): void;
  open(b: EngineBuild, task: number, link: TaskLink, resume?: string): Promise<AgentSession>;
  closed(s: AgentSession): void;
  merge(b: EngineBuild, task: number): Promise<Result>;
  check(b: EngineBuild, task: number): Promise<Result>;
};

const RETRY_MS = 10_000;

// Carries out what the engine decides for one build. The state is saved before a command runs, so after a crash the
// engine knows what was started.
export class BuildRunner {
  private agents = new Map<number, TaskAgent>();
  private events: BuildEvent[] = [];
  private stepping = false;
  private closed = false;
  private timers: { wake?: NodeJS.Timeout; retry?: NodeJS.Timeout } = {};

  constructor(
    private saved: EngineBuild,
    private deps: RunnerDeps,
  ) {}

  get state() {
    return this.saved.build;
  }

  // An event a command leads to waits until the other commands of the same step have run.
  send(e: Sent) {
    if (this.closed) return;
    this.events.push({ ...e, at: Date.now() } as BuildEvent);
    this.play();
  }

  close() {
    this.closed = true;
    clearTimeout(this.timers.wake);
    clearTimeout(this.timers.retry);
    for (const a of this.agents.values()) a.abandon();
    this.agents.clear();
  }

  private play() {
    if (this.stepping) return;
    this.stepping = true;
    clearTimeout(this.timers.retry);
    try {
      for (let e = this.events[0]; e; e = this.events[0]) this.take(e);
    } catch (err) {
      // The event stays, so nothing runs that is not on disk.
      log('build', `could not save build ${this.saved.id}`, err);
      this.timers.retry = setTimeout(() => this.play(), RETRY_MS);
    } finally {
      this.stepping = false;
    }
  }

  private take(e: BuildEvent) {
    const next = this.step(e);
    if (next) this.save({ build: next.build });
    this.events.shift();
    for (const c of next?.commands ?? []) this.obey(c);
  }

  // An event the engine cannot take is dropped, so it does not hold up the ones after it.
  private step(e: BuildEvent) {
    try {
      return step(this.saved.build, e);
    } catch (err) {
      log('build', `build ${this.saved.id} dropped ${e.kind}`, err);
      return null;
    }
  }

  private save(patch: Partial<EngineBuild>) {
    const next = { ...this.saved, ...patch };
    this.deps.write(next);
    this.saved = next;
  }

  private obey(c: Command) {
    switch (c.kind) {
      case 'start':
        return this.launch(c, () => this.brief(c.task));
      case 'resume':
        return this.launch(c, async () => resumeBrief(c.why, c.say.length > 0), c.session);
      case 'say':
        return this.agents.get(c.task)?.tell(c.say);
      case 'stop':
        return this.stop(c);
      case 'merge':
        return this.result('merge_result', c.task, this.deps.merge(this.saved, c.task));
      case 'check':
        return this.result('check_result', c.task, this.deps.check(this.saved, c.task));
      case 'save':
        return void this.record(c);
      case 'wait':
        clearTimeout(this.timers.wake);
        this.timers.wake = after(c.until, () => this.send({ kind: 'time' }));
    }
  }

  private launch(c: { task: number; try: number; say: Say[] }, text: () => Promise<string>, session?: string) {
    const agent: TaskAgent = new TaskAgent({
      task: c.task,
      try: c.try,
      session,
      open: (link) => this.deps.open(this.saved, c.task, link, session),
      closed: (s) => this.deps.closed(s),
      report: (e) => this.report(agent, e),
      commits: () => this.commits(c.task),
    });
    this.agents.set(c.task, agent);
    void agent.begin(text, c.say);
  }

  private report(agent: TaskAgent, e: Sent) {
    const gone = e.kind === 'agent_ended' || e.kind === 'session_lost' || (e.kind === 'limit' && e.task !== undefined);
    if (gone && e.task !== undefined && this.agents.get(e.task) === agent) this.agents.delete(e.task);
    this.send(e);
  }

  private stop(c: Extract<Command, { kind: 'stop' }>) {
    const agent = this.agents.get(c.task);
    if (agent && (!c.session || c.session === agent.session)) agent.stop();
  }

  private async brief(task: number) {
    // A later try keeps the first one's base: its commits are the task's too.
    if (this.saved.bases[task] === undefined) {
      const head = await headOf(this.saved.cwd);
      this.save({ bases: { ...this.saved.bases, [task]: head } });
    }
    return taskBrief(this.saved, task);
  }

  private async commits(task: number) {
    const base = this.saved.bases[task];
    return base ? (await since(this.saved.cwd, base)).map((c) => c.hash) : null;
  }

  private result(kind: 'merge_result' | 'check_result', task: number, work: Promise<Result>) {
    void work
      .catch((err): Result => ({ ok: false, detail: errText(err) }))
      .then((r) => this.send({ kind, task, ...r }));
  }

  private async record(c: Extract<Command, { kind: 'save' }>) {
    try {
      await saveTask(this.saved, c);
      this.send({ kind: 'saved', task: c.task });
    } catch (err) {
      log('build', `could not write the result of task ${c.task}`, err);
      if (!this.closed) setTimeout(() => void this.record(c), RETRY_MS).unref?.();
    }
  }
}
