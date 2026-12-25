// One build on the stub: the server's own engine, with the agents, merges and checks played instead of run. A script gives
// events a time in the past; what you press later gets the time of now.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { EngineBuild } from '../../../server/src/session/build/engine/runner';
import { newBuild, step } from '../../../server/src/session/build/engine/engine';
import { everyTask } from '../../../server/src/session/build/engine/draft';
import type {
  Adding,
  BuildEvent,
  Command,
  EngineFeature,
  Needs,
  StepOut,
} from '../../../server/src/session/build/engine/types';
import { isOver } from '../../../server/src/session/build/engine/view';
import { readState } from '../../../server/src/session/build/design/designFiles';
import { builtDir, sentBackTask } from '../../../shared/build/design';
import { addTasks, finalCheck, markAside, tickTask } from '../../../shared/build/specTasks';
import { taskList } from '../../../shared/build/taskPart';
import { picturesOf } from './pages';
import type { DID } from './refunds';

type Sent = BuildEvent extends infer E ? (E extends BuildEvent ? Omit<E, 'at'> : never) : never;
const MIN = 60_000;
const FIXTURES = path.join(import.meta.dir, '../fixtures/refunds');
// How long the server's part of a task takes in a script.
const SECONDS: Partial<Record<Command['kind'], number>> = { merge: 4, check: 48, save: 1 };

type New = Pick<EngineBuild, 'id' | 'home' | 'spec' | 'chat' | 'title' | 'plan'> & {
  helpers: number;
  features?: EngineFeature[];
};

export class PlayedBuild {
  b: EngineBuild;
  // Your messages to each task's agent.
  readonly said: Record<number, { at: number; text: string }[]> = {};
  // The next check waits for you.
  stuck = false;
  // Told after each event of now, with the build from before it.
  changed: (before: EngineBuild) => void = () => undefined;
  // The time of a script, none once it is over.
  private clock?: number;
  private events: BuildEvent[] = [];
  private stepping = false;

  constructor(
    { features, helpers, ...o }: New,
    private did: typeof DID,
    startedAt = Date.now(),
  ) {
    const text = readFileSync(path.join(o.home, o.spec), 'utf8');
    const list = taskList(text);
    const design = o.plan ? readState(o.home, o.plan) : null;
    const screens = design?.list.screens.map(({ id, name, app, change, why }) => {
      const version = design.approved[id];
      const { states = [] } = design.versions.find((v) => v.screen === id && v.version === version) ?? {};
      const tasks = list.filter((t) => t.screens.includes(name)).map((t) => t.n);
      return { id, name, app, change, why, version, states, tasks };
    });
    const build = newBuild(list, helpers, finalCheck(text).command, features);
    this.b = {
      ...o,
      ...(design && { design: o.plan }),
      cwd: o.home,
      provider: 'claude',
      runtime: 'claude-sdk',
      bases: {},
      startedAt,
      build: { ...build, status: 'waiting', final: true, ...(screens && { screens }) },
    };
  }

  // Runs a script of events, each with the minutes before `now` it happened.
  script(now: number, play: (at: (ago: number) => void) => void) {
    play((ago) => {
      this.clock = Math.max(this.clock ?? 0, now - ago * MIN);
    });
    this.clock = undefined;
  }

  send(e: Sent) {
    this.events.push({ ...e, at: this.clock ?? Date.now() } as BuildEvent);
    if (this.stepping) return;
    this.stepping = true;
    const before = this.b;
    try {
      for (let next = this.events.shift(); next; next = this.events.shift()) this.take(next);
    } finally {
      this.stepping = false;
    }
    if (this.clock === undefined) this.changed(before);
  }

  private take(e: BuildEvent) {
    const { build, commands } = step(this.b.build, e);
    const b = { ...this.b, build };
    this.b = { ...b, endedAt: isOver(b) ? (this.b.endedAt ?? e.at) : undefined };
    for (const c of commands) this.obey(c);
  }

  private live(task: number) {
    return { task, try: everyTask(this.b.build).find((t) => t.n === task)?.tries.length ?? 0 };
  }

  private obey(c: Command) {
    if (this.clock !== undefined) this.clock += (SECONDS[c.kind] ?? 0) * 1000;
    switch (c.kind) {
      case 'start':
        this.b = { ...this.b, bases: { [c.task]: Bun.hash(this.b.id).toString(16).slice(0, 7), ...this.b.bases } };
        this.send({ kind: 'agent_started', task: c.task, try: c.try, session: `${this.b.id}-s${c.task}-${c.try}` });
        return this.hear(c);
      case 'resume':
      case 'say':
        return this.hear(c);
      case 'stop':
        if (c.session) return;
        return this.send({ kind: 'agent_ended', task: c.task, try: c.try, reason: 'Stopped', passes: false });
      case 'merge':
        return this.send({ kind: 'merge_result', task: c.task, ok: true, detail: '' });
      case 'check':
        return this.check(c.task);
      case 'save':
        this.spec((text) => tickTask(text, c.task));
        return this.send({ kind: 'saved', task: c.task });
      case 'aside':
        return this.spec((text) => markAside(text, c.task, c.why));
      case 'add':
        return this.add(c);
    }
  }

  // The agent takes in what it is told.
  private hear(c: Extract<Command, { kind: 'start' | 'resume' | 'say' }>) {
    for (const { id, from, text } of c.say) {
      if (from === 'you') this.said[c.task] = [...(this.said[c.task] ?? []), { at: this.clock ?? Date.now(), text }];
      this.send({ kind: 'said', task: c.task, try: c.try, id });
    }
  }

  private check(task: number) {
    if (this.stuck) {
      this.stuck = false;
      const detail = 'src/shop.ts has changes of your own. Clear that up in /demo-shop, then answer here.';
      return this.send({ kind: 'check_result', task, ok: false, yours: true, detail });
    }
    this.send({ kind: 'check_result', task, ok: true, detail: 'Check passed in 48s' });
  }

  private spec(change: (text: string) => string) {
    const file = path.join(this.b.home, this.b.spec);
    writeFileSync(file, change(readFileSync(file, 'utf8')));
  }

  private unknown() {
    const list = taskList(readFileSync(path.join(this.b.home, this.b.spec), 'utf8'));
    return list.slice(this.b.build.tasks.length);
  }

  private textOf(a: Exclude<Adding, { plan: string }>) {
    if ('text' in a) return [a.text, ...(a.under ?? [])].join('\n');
    const screen = this.b.build.screens?.find((x) => x.id === a.screen);
    if (!screen) throw new Error(`The build has no screen ${a.screen}`);
    return sentBackTask('', { ...a, slug: this.b.design ?? '', screen, version: screen.version });
  }

  // A screen that goes back becomes a task.
  private add({ items }: Extract<Command, { kind: 'add' }>) {
    // The stub writes no plan for a feature it finds, so that one stays a plan.
    const added = items.flatMap((a) => {
      if ('plan' in a) {
        this.send({ kind: 'not_joined', id: a.id, why: 'The stub does not build it' });
        return [];
      }
      const [text = '', ...under] = this.textOf(a).split('\n');
      const files = a.files.length ? [`  Files: ${a.files.map((f) => `\`${f}\``).join(', ')}`] : [];
      this.spec((md) => addTasks(md, [[text, ...files, ...under].join('\n')]));
      return { id: a.id, text };
    });
    if (added.length) this.send({ kind: 'added', items: added, found: this.unknown() });
  }

  // A task you or the chat adds.
  addTask(text: string, files: string[] = []) {
    const line = text.replace(/\s+/g, ' ').trim();
    const under = files.length ? `\n  Files: ${files.map((f) => `\`${f}\``).join(', ')}` : '';
    this.spec((md) => addTasks(md, [`${line}${under}`]));
    for (const t of this.unknown()) this.send({ kind: 'add_task', ...t });
  }

  // What an agent reports.
  done(task: number) {
    const { summary = '', works } = this.did[task] ?? {};
    const commits = [Bun.hash(`task ${task}`).toString(16).padStart(7, '0').slice(0, 7)];
    this.send({ kind: 'task_done', ...this.live(task), summary, works, commits });
  }
  blocked(task: number, needs: Needs) {
    this.send({ kind: 'task_blocked', ...this.live(task), needs });
  }
  lost(task: number) {
    this.send({ kind: 'session_lost', ...this.live(task), reason: 'Its saved session is gone' });
  }
  // filled: only the first state, as an agent hands in while it still builds.
  shot(task: number, screen: string, filled = false) {
    const pictures = this.pictures(screen).filter((p) => !filled || p.state === 'filled');
    this.send({ kind: 'shot', ...this.live(task), screen, pictures });
  }
  // The review or the recap that runs now.
  ends(
    out: StepOut,
    differences: Record<string, { state: 'filled' | 'failed'; x: number; y: number; text: string }[]> = {},
  ) {
    const t = this.b.build.steps?.find((s) => s.step === 'build');
    if (!t) throw new Error('No review or recap runs');
    const screens = (t.due ?? []).map((id) => ({
      id,
      pictures: this.pictures(id),
      differences: differences[id] ?? [],
    }));
    this.send({ kind: 'step_done', ...this.live(t.n), out, ...(t.due && { screens }) });
  }

  private pictures(screen: string) {
    const dir = path.join(this.b.home, builtDir(this.b.design ?? ''));
    mkdirSync(dir, { recursive: true });
    const all = picturesOf(screen);
    for (const { file } of all) cpSync(path.join(FIXTURES, file), path.join(dir, file));
    return all;
  }
}
