import { everyTask } from './draft.js';
import { newBuild, step } from './engine.js';
import type { Build, BuildEvent, Command, EngineTask } from './types.js';

export const MIN = 60_000;
export type Sent = BuildEvent extends infer E ? (E extends BuildEvent ? Omit<E, 'at'> : never) : never;

// Plays events against the engine, with the answers a runner that does everything at once would give.
export class Play {
  b: Build;
  at = 0;
  all: Command[] = [];

  constructor(files: string[][], atOnce = 1) {
    this.b = newBuild(
      files.map((f, i) => ({ text: `Task ${i + 1}`, files: f })),
      atOnce,
    );
    this.send({ kind: 'begin' });
  }

  // The commands the event led to. The state goes through JSON, as it does on disk.
  send(e: Sent, after = 1000): Command[] {
    this.at += after;
    const out = step(JSON.parse(JSON.stringify(this.b)), { ...e, at: this.at } as BuildEvent);
    this.b = out.build;
    this.all.push(...out.commands);
    for (const c of out.commands) this.obey(c);
    return out.commands;
  }

  private obey(c: Command) {
    if (c.kind === 'start')
      this.send({ kind: 'agent_started', task: c.task, try: c.try, session: c.chat ?? `s${c.task}.${c.try}` });
    if (c.kind === 'say' || c.kind === 'start' || c.kind === 'resume')
      for (const s of c.say) this.send({ kind: 'said', task: c.task, try: c.try, id: s.id });
    if (c.kind === 'stop' && !c.session)
      this.send({ kind: 'agent_ended', task: c.task, try: c.try, reason: 'stopped', passes: false });
  }

  task = (n = 1) => everyTask(this.b).find((t) => t.n === n) as EngineTask;
  live = (n = 1) => ({ task: n, try: this.task(n).tries.length });
  kinds = (task?: number) =>
    this.all.filter((c) => task === undefined || ('task' in c && c.task === task)).map((c) => c.kind);
  briefs = (n = 1) => this.kinds(n).filter((k) => k === 'start').length;
  last = <K extends Command['kind']>(kind: K) =>
    this.all.filter((c): c is Extract<Command, { kind: K }> => c.kind === kind).at(-1);
  whys = () => this.b.history.map((h) => `${h.did}: ${h.why}`);

  turnEnds = (busy: boolean, n = 1) => this.send({ kind: 'turn_ended', ...this.live(n), busy });
  done = (n = 1, commits = ['abc']) => this.send({ kind: 'task_done', ...this.live(n), summary: `Did ${n}`, commits });
  crash = (n = 1, passes = true) =>
    this.send({ kind: 'agent_ended', ...this.live(n), reason: 'Connection lost', passes });
  merged = (n = 1) => this.send({ kind: 'merge_result', task: n, ok: true, detail: '' });
  // The result of the check of a feature, by the number of the step.
  checked = (n = 1001, ok = true) => this.send({ kind: 'check_result', task: n, ok, detail: ok ? 'Passed' : '1 test' });
  finish(n = 1, commits?: string[]) {
    this.done(n, commits);
    this.merged(n);
    this.send({ kind: 'saved', task: n });
  }
}

export const kindsOf = (cs: Command[]) => cs.map((c) => c.kind);
