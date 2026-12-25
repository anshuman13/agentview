import type { Account, AgentRuntime, Effort, Provider } from '../../../../../shared/protocol.js';
import { errText } from '../../../../../shared/util.js';
import { log } from '../../../log.js';
import type { TaskLink } from '../../../agent/types.js';
import type { AgentSession } from '../../session.js';
import { after } from '../../wakeups.js';
import { headOf } from '../commits.js';
import { joinFound, takeFound, writeFound } from '../plan/foundPlan.js';
import { tidyTasks } from '../tidy.js';
import { FIX_BRIEF, resumeBrief, taskBrief } from './brief.js';
import { everyTask } from './draft.js';
import { step } from './engine.js';
import { stepBrief } from './stepBrief.js';
import { CHECK_MS, LaneWork } from './lane/lane.js';
import { changedIn, looseOf, pieceText, piecesLeft, provePiece } from './lane/pieces.js';
import { addItems, addToSpec, joinSpec, saveAside, saveTask, unknownTasks } from './record.js';
import { dropShots, takeCompared } from './screens.js';
import { settledAnswer, type Settled } from './settled.js';
import { TaskAgent, type Sent } from './taskAgent.js';
import { commitsOf, folderOf, needsTree, newTree, setUp, treeOf, type Tree } from './lane/trees.js';
import type { Adding, Build, BuildEvent, Command, EngineScreen, NewFeature, Say } from './types.js';

export type EngineBuild = {
  id: string;
  // The folder it builds in, and its spec from there.
  cwd: string;
  spec: string;
  // The folder of the chat it belongs to, and the session that chat had then. Later ones are linked to it.
  home: string;
  chat: string;
  title: string;
  // The slug of its design, in the chat's folder. The real pictures of its screens go there too.
  design?: string;
  // Its plan, by slug.
  plan?: string;
  startedAt: number;
  endedAt?: number;
  provider: Provider;
  runtime: AgentRuntime;
  account?: Account;
  model?: string;
  effort?: Effort;
  // The branch it builds on: nothing is merged while the folder is on another one. Empty without a branch.
  branch?: string;
  // The helpers you set for it.
  helpers?: number;
  // The commit each task started from, so its own can be told apart. Empty where there is none.
  bases: Record<number, string>;
  // The commit the last checked piece of each task ended at.
  proved?: Record<number, string>;
  // What was changed and not committed in the build's own folder when a task began there. It is never committed.
  dirty?: Record<number, string[]>;
  // The worktree of each task that has one. A task without one works in the build's own folder.
  trees?: Record<number, Tree>;
  // What you answered before it started, by task.
  settled?: Record<number, Settled>;
  // The commit the check command passed on last.
  checked?: { head: string; command: string };
  build: Build;
};

// Features to add, each task as the lines it gets in the spec. design: the slug of their drawings, for a build without.
// settled: what you answered for them, by their place in the build.
export type Joining = {
  features: NewFeature<string>[];
  screens?: EngineScreen[];
  design?: string;
  settled?: Record<number, Settled>;
};

export type RunnerDeps = {
  write(b: EngineBuild): void;
  // After an event, with the state from before it.
  changed?(b: EngineBuild, before: Build): void;
  // A task or the check command waits for you.
  needsYou?(b: EngineBuild, c: Extract<Command, { kind: 'needs_you' }>): void;
  open(b: EngineBuild, task: number, cwd: string, link: TaskLink, resume?: string): Promise<AgentSession>;
  closed(s: AgentSession): void;
  // The first session of the chat it belongs to, while that is open.
  chatOf?(b: EngineBuild): string | undefined;
  // How many tasks the usage limits leave room for.
  room?(b: EngineBuild): number | undefined;
  // The weekly usage in percent.
  week?(b: EngineBuild): number | undefined;
  checkMs?: number;
};

const RETRY_MS = 10_000;

// Carries out what the engine decides for one build. The state is saved before a command runs, so after a crash the
// engine knows what was started.
export class BuildRunner {
  private agents = new Map<number, TaskAgent>();
  private events: BuildEvent[] = [];
  private stepping = false;
  private closed = false;
  private lane: LaneWork;
  // The spec's list is changed by one at a time, so a task's place there stays its number.
  private spec: Promise<unknown> = Promise.resolve();
  // Worktrees are made and removed one at a time.
  private trees: Promise<unknown> = Promise.resolve();
  private timers: { wake?: NodeJS.Timeout; retry?: NodeJS.Timeout } = {};

  constructor(
    private saved: EngineBuild,
    private deps: RunnerDeps,
  ) {
    this.lane = new LaneWork({ build: () => this.saved, save: (patch) => this.save(patch), checkMs: deps.checkMs });
  }

  get state() {
    return this.saved.build;
  }

  get build() {
    return this.saved;
  }

  // A task you or the engine adds goes in the spec first, after those someone else wrote there meanwhile.
  add(text: string, files: string[] = []) {
    return this.atEnd(async () => {
      await addToSpec(this.saved, text, files);
      await this.takeNew();
    });
  }

  // Features that are built after the ones there. make gets the number of tasks before them, and may refuse.
  // found: what a search asked for, by its id in the state.
  addFeatures(make: (from: number) => Joining, found?: { id: number; why: string }) {
    return this.atEnd(async () => {
      const { features, screens, design, settled } = make(this.state.tasks.length);
      const first = this.saved.design ? undefined : design;
      await joinSpec(
        this.saved,
        features.flatMap((f) => f.tasks),
        first,
      );
      if (first) this.save({ design: first });
      if (settled) this.save({ settled: { ...this.saved.settled, ...settled } });
      const there = await unknownTasks(this.saved);
      const taken = features.map((f) => ({ ...f, tasks: there.splice(0, f.tasks.length) }));
      this.send({ kind: 'add_features', features: taken, ...(screens && { screens }), ...(found && { found }) });
    });
  }

  // Takes work the search found out of the branch again. Saved after that, so one that fails can be tried again.
  async takeOut(feature: string) {
    await this.lane.takeOut(feature);
    this.send({ kind: 'removed', feature });
  }

  private async takeNew() {
    for (const t of await unknownTasks(this.saved)) this.send({ kind: 'add_task', ...t });
  }

  // Changes the end of the spec's list, in turn with the others and after what is new there.
  private atEnd(work: () => Promise<void>) {
    const next = this.spec.then(async () => {
      if (this.closed || this.state.status === 'stopped') throw new Error('The build has stopped');
      await this.takeNew();
      await work();
    });
    this.spec = next.catch(() => undefined);
    return next;
  }

  setChat(chat: string) {
    this.save({ chat });
  }

  setHelpers(helpers: number) {
    this.save({ helpers });
    this.send({ kind: 'set', atOnce: Math.max(1, helpers) });
  }

  // An event a command leads to waits until the other commands of the same step have run.
  send(e: Sent) {
    if (this.closed) return;
    const limits = { room: this.deps.room?.(this.saved), week: this.deps.week?.(this.saved) };
    this.events.push({ ...e, at: Date.now(), ...limits } as BuildEvent);
    this.play();
  }

  close() {
    this.closed = true;
    clearTimeout(this.timers.wake);
    clearTimeout(this.timers.retry);
    this.lane.stop();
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
    const before = this.saved.build;
    if (next) this.save({ build: next.build, endedAt: this.ended(next.build, e.at) });
    this.events.shift();
    for (const c of next?.commands ?? []) this.obey(c);
    if (next) this.deps.changed?.(this.saved, before);
    // A build that is done takes work again, so a stop leaves its lane alone.
    if (e.kind === 'stop' && this.state.status === 'stopped') this.lane.stop();
    if ((e.kind === 'saved' || e.kind === 'step_done') && this.saved.design) dropShots(this.saved, e.task);
    if (['stop', 'restart', 'saved', 'agent_ended'].includes(e.kind)) this.tidy();
  }

  private ended(b: Build, at: number) {
    return b.status === 'done' || b.status === 'stopped' ? (this.saved.endedAt ?? at) : undefined;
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
    if (this.closed) throw new Error('The host is ending');
    const next = { ...this.saved, ...patch };
    this.deps.write(next);
    this.saved = next;
  }

  private obey(c: Command) {
    switch (c.kind) {
      case 'start':
        return this.launch(c, () => this.brief(c.task, Boolean(c.chat)), c.chat);
      case 'resume':
        return this.launch(c, () => this.goOn(c), c.session);
      case 'say':
        return this.agents.get(c.task)?.tell(c.say);
      case 'stop':
        return this.stop(c);
      case 'merge':
      case 'check':
        return void this.lane.run(c.kind, c.task).then((r) => r && this.send(r));
      case 'save':
        return void this.record(c);
      case 'needs_you':
        return this.deps.needsYou?.(this.saved, c);
      case 'add':
        return this.addAll(c.items);
      case 'aside':
        return void this.inSpec(() => saveAside(this.saved, c.task, c.why));
      case 'wait':
        clearTimeout(this.timers.wake);
        this.timers.wake = after(c.until, () => this.send({ kind: 'time' }));
    }
  }

  private addAll(all: Adding[]) {
    const items = all.flatMap((a) => ('plan' in a ? [] : [a]));
    if (items.length)
      void this.inSpec(async () => {
        const there = await addItems(this.saved, items);
        this.send({ kind: 'added', items: there, found: await unknownTasks(this.saved) });
      });
    for (const a of all) if ('plan' in a) void this.addFound(a);
  }

  // The plan of a search is built without you. One that cannot be added stays a plan.
  private async addFound({ id, why, plan }: Extract<Adding, { plan: string }>) {
    try {
      await this.addFeatures((from) => joinFound(this.saved, plan, from), { id, why });
    } catch (err) {
      log('build', `could not add the plan ${plan} to build ${this.saved.id}`, err);
      this.send({ kind: 'not_joined', id, why: errText(err) });
    }
  }

  private launch(c: { task: number; try: number; say: Say[] }, text: () => Promise<string>, session?: string) {
    const kind = this.kindOf(c.task);
    const agent: TaskAgent = new TaskAgent({
      kind: kind === 'review' || kind === 'recap' || kind === 'look' ? kind : 'task',
      task: c.task,
      try: c.try,
      session,
      open: (link) => this.deps.open(this.saved, c.task, folderOf(this.saved, c.task), link, session),
      closed: (s) => this.deps.closed(s),
      report: (e) => this.report(agent, e),
      commits: () => commitsOf(this.saved, c.task),
      loose: () => looseOf(this.saved, c.task),
      prove: (cut) => this.prove(c.task, cut),
      compared: (r) => takeCompared(this.saved, c.task, r),
      plan: (input) => writeFound(this.saved, this.chat, input),
      found: (r) => takeFound(this.saved, this.chat, r),
      settled: (tool, input) => settledAnswer(this.saved.settled?.[c.task], tool, input),
    });
    this.agents.set(c.task, agent);
    void agent.begin(text, c.say);
  }

  // The first session of its chat, which its plans belong to.
  private get chat() {
    return this.deps.chatOf?.(this.saved) ?? this.saved.chat;
  }

  private kindOf(task: number) {
    return everyTask(this.state).find((t) => t.n === task)?.kind;
  }

  private report(agent: TaskAgent, e: Sent) {
    const gone = e.kind === 'agent_ended' || e.kind === 'session_lost' || (e.kind === 'limit' && e.task !== undefined);
    if (gone && e.task !== undefined && this.agents.get(e.task) === agent) this.agents.delete(e.task);
    this.send(e.kind === 'asking' && !this.hasGit(e.task) ? { ...e, alone: true } : e);
  }

  // Without git there are no worktrees, so nothing can work beside it. A review has no base of its own.
  private hasGit(task: number) {
    const { bases } = this.saved;
    return this.kindOf(task) ? Object.values(bases).some(Boolean) : Boolean(bases[task]);
  }

  private stop(c: Extract<Command, { kind: 'stop' }>) {
    const agent = this.agents.get(c.task);
    if (agent && (!c.session || c.session === agent.session)) agent.stop();
  }

  // chat: it goes on in the chat of the agent that built what it fixes.
  private async brief(task: number, chat = false) {
    if (this.kindOf(task)) return stepBrief(this.saved, task);
    // A later try keeps the first one's base and folder: its commits are the task's too.
    if (this.saved.bases[task] === undefined) {
      const base = await headOf(this.saved.cwd);
      const tree =
        base && needsTree(this.saved, task)
          ? await newTree(this.saved, task, this.state.tasks[task - 1].chat)
          : undefined;
      const dirty = base && !tree ? await changedIn(this.saved.cwd) : undefined;
      this.save({
        bases: { ...this.saved.bases, [task]: base },
        ...(dirty && { dirty: { ...this.saved.dirty, [task]: [...dirty.tracked, ...dirty.added] } }),
        ...(tree && { trees: { ...this.saved.trees, [task]: tree } }),
      });
    }
    await this.readyFolder(task);
    return `${chat ? FIX_BRIEF : ''}${await taskBrief(this.saved, task, await this.piece(task))}`;
  }

  private async goOn(c: Extract<Command, { kind: 'resume' }>) {
    await this.readyFolder(c.task);
    return resumeBrief(c.why, c.say.length > 0, await this.piece(c.task));
  }

  // Makes the task's worktree, or puts it back when its folder is gone.
  private readyFolder(task: number) {
    return this.inTrees(async () => {
      const tree = treeOf(this.saved, task);
      if (!tree) return;
      await setUp(this.saved, tree, this.saved.bases[task]);
      if (!tree.ready) this.setTree(task, { ...tree, ready: true });
    });
  }

  private setTree(task: number, tree: Tree | undefined) {
    const { [task]: _, ...rest } = this.saved.trees ?? {};
    this.save({ trees: tree ? { ...rest, [task]: tree } : rest });
  }

  private inTrees(work: () => Promise<void>) {
    const next = this.trees.then(work);
    this.trees = next.catch(() => undefined);
    return next;
  }

  // Checks and commits the piece a task is at, and says what comes after it.
  private async prove(task: number, cut: AbortSignal) {
    const [piece, next] = await piecesLeft(this.saved, task);
    const name = piece?.name ?? this.saved.build.tasks[task - 1].text;
    const again = await provePiece(this.saved, task, name, this.deps.checkMs ?? CHECK_MS, cut);
    if (cut.aborted) return null;
    if (again) return { again };
    this.save({ proved: { ...this.saved.proved, [task]: await headOf(folderOf(this.saved, task)) } });
    const go = piece && next && `The subtask is checked and committed. Now build ${pieceText(next)}.`;
    return { place: piece?.place, ...(go && { next: go }) };
  }

  private async piece(task: number) {
    const [piece] = this.kindOf(task) ? [] : await piecesLeft(this.saved, task);
    return piece ? pieceText(piece) : '';
  }

  // Removes the worktrees of tasks that are over, once their agent has gone.
  private tidy() {
    void this.inTrees(async () => {
      if (this.closed) return;
      const over = this.state.tasks.filter((t) => this.state.status === 'stopped' || t.step === 'done');
      const idle = over.filter((t) => t.agent === 'off' && !this.agents.has(t.n));
      for (const n of await tidyTasks(this.saved, idle)) this.setTree(n, undefined);
    }).catch((err) => log('build', `could not tidy build ${this.saved.id}`, err));
  }

  // A change to the spec, in turn with the others. It is tried again until it is written, and can run twice.
  private async inSpec(work: () => Promise<void>) {
    const next = this.spec.then(() => (this.closed ? undefined : work()));
    this.spec = next.catch(() => undefined);
    try {
      await next;
    } catch (err) {
      log('build', `could not change the spec of build ${this.saved.id}`, err);
      if (!this.closed) setTimeout(() => void this.inSpec(work), RETRY_MS).unref?.();
    }
  }

  private async record(c: Extract<Command, { kind: 'save' }>) {
    try {
      // In turn with other changes to the list.
      const saving = this.spec.then(async () => {
        await saveTask(this.saved, c);
        this.send({ kind: 'saved', task: c.task });
      });
      this.spec = saving.catch(() => undefined);
      await saving;
    } catch (err) {
      log('build', `could not write the result of task ${c.task}`, err);
      if (!this.closed) setTimeout(() => void this.record(c), RETRY_MS).unref?.();
    }
  }
}
