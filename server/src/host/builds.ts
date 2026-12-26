import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  BUILD_CAP_PCT,
  BUILD_USAGE,
  hhmm,
  stopWords,
  untilAt,
  type BuildArgs,
  type PauseRequest,
} from '../../../shared/build/build.js';
import { oneLine } from '../../../shared/build/design.js';
import { morePrompt } from '../../../shared/build/plan/plan.js';
import { finalCheck, isSpecPath, specSlug } from '../../../shared/build/specTasks.js';
import { taskTexts } from '../../../shared/build/taskPart.js';
import type { BuildAct, BuildTranscript, BuildView, ChatEvent, RunOp } from '../../../shared/protocol.js';
import { errText, plural } from '../../../shared/util.js';
import { strategyOf } from '../agent/registry.js';
import { rootOf } from '../agent/subChats.js';
import type { ChatBuilds } from '../agent/types.js';
import { linkBuild } from '../board/link.js';
import { onBattery } from '../integrations/battery.js';
import { pageBefore } from '../session/eventLog.js';
import { specFile } from '../session/build/engine/brief.js';
import { everyTask } from '../session/build/engine/draft.js';
import { featureOfScreen, idOf, isDone, isRemoved, stateOf } from '../session/build/engine/features.js';
import { hasRest } from '../session/build/engine/notBuilt.js';
import { answerProblem } from '../session/build/engine/problems.js';
import type { BuildRunner, EngineBuild } from '../session/build/engine/runner.js';
import type { EngineFeature } from '../session/build/engine/types.js';
import { flowOf, isOver, linesOf, viewOf } from '../session/build/engine/view.js';
import { closeSpec, joinPlan } from '../session/build/plan/joinPlan.js';
import { takeApproved } from '../session/build/plan/planActs.js';
import { readPlan, type SavedPlan } from '../session/build/plan/planFiles.js';
import { unsentOn } from '../session/build/specComments.js';
import type { AgentSession } from '../session/session.js';
import { shareRequests, showBuild } from './buildChats.js';
import {
  allBuilds,
  anotherRuns,
  buildOf,
  requestsOf,
  runnerOf,
  sessionsOf,
  startEngineBuild,
  taskOf,
  weekFull,
  weekUsed,
} from './engine.js';
import { runs } from './listing.js';
import type { BuildAsk } from './protocol.js';
import { runningAgents } from './restore/restore.js';

// The builds of a chat on the engine: started, steered and read here, for the apps and for the chat's own agent.

// Only a Claude chat of yours has them. One with a build in the chat itself finishes that first.
export const onEngine = (chat: AgentSession) =>
  chat.driver.provider === 'claude' && !chat.driver.unattended && !chat.task && !runs.buildFor(chat.id);

type Start = { until?: number; more?: string; auto?: boolean; helpers?: number };
type What = Start & {
  spec: string;
  title?: string;
  plan?: string;
  features?: EngineFeature[];
  check?: string;
  refusedCheck?: boolean;
  settled?: EngineBuild['settled'];
};

// The chat's own worktree, where it has one, so its branch gets the work.
async function folderOf(chat: AgentSession) {
  await chat.tree?.ensure();
  return chat.tree?.folder ?? chat.cwd;
}

function checkWeek(chat: AgentSession) {
  const week = weekUsed(chat.driver.account);
  if (week >= BUILD_CAP_PCT) throw new Error(`weekly usage is ${week}%, and builds stop at ${BUILD_CAP_PCT}%`);
}

async function start(chat: AgentSession, { spec, title = specSlug(spec), until, more, ...o }: What) {
  if (!onEngine(chat)) throw new Error('This chat cannot run a build on the engine');
  if (chat.state.session.readOnly) throw new Error('This chat is read-only');
  checkWeek(chat);
  const file = specFile({ cwd: chat.cwd, spec });
  if (!existsSync(file)) throw new Error(`No spec at ${spec}`);
  const unsent = unsentOn(runs, chat.cwd, spec);
  if (unsent) throw new Error(unsent);
  const cwd = await folderOf(chat);
  const { model, effort, runtime = 'claude-sdk', sessionId } = chat.state.session;
  const { check, refusedCheck, auto, features, ...rest } = o;
  const id = await startEngineBuild(
    {
      ...rest,
      title,
      cwd,
      home: chat.cwd,
      // A spec that is not in the worktree is the one in the project.
      spec: cwd === chat.cwd ? spec : file,
      chat: sessionId ?? '',
      provider: chat.driver.provider,
      runtime,
      account: chat.driver.account,
      ...(model && { model }),
      ...(effort && { effort }),
    },
    // A stop time that has passed since you set it does not count.
    { chatId: chat.id, check, refusedCheck, auto, features, ...(until && until > Date.now() && { until, more }) },
  );
  if (sessionId) void linkBuild(chat.cwd, spec, sessionId);
  return id;
}

const startedLine = (id: string) => {
  const b = buildOf(id);
  if (!b) return 'Build started';
  const { until, more, auto, status } = b.build;
  const how = `${auto ? ', no approval' : ''}${until ? stopWords(hhmm(until), more) : ''}`;
  return status === 'waiting' ? `${b.title}: starts after the build before it` : `${b.title}: build started${how}`;
};

// The parts of an approved plan come after the features of a build that goes on. That one keeps its own check command.
async function join(chat: AgentSession, b: EngineBuild, saved: SavedPlan) {
  if (chat.state.session.readOnly) throw new Error('This chat is read-only');
  checkWeek(chat);
  await (runnerOf(b.id) as BuildRunner).addFeatures((from) => joinPlan(buildOf(b.id) ?? b, saved, from));
  closeSpec(b.home, saved.plan.slug);
  const names = saved.plan.parts.map((p) => p.name);
  return `${b.title}: ${names.join(', ')} ${names.length > 1 ? 'come' : 'comes'} after what is there`;
}

// Build all: the plan you approved, with its parts and its check command. One made for the build that goes on joins it, and
// starts its own when that has ended meanwhile.
export async function startPlan(chat: AgentSession, slug: string, asked: NonNullable<SavedPlan['how']>) {
  const { spec, check, refusedCheck, settled, features, title, saved, giveBack } = takeApproved(chat.cwd, slug);
  try {
    const into = saved.joins && (await buildsOf(chat)).find((b) => !isOver(b) && b.home === chat.cwd);
    const { until, more: look } = asked;
    const more = look === true ? morePrompt(saved.plan) : look;
    const how = { ...asked, more };
    if (into) {
      chat.system(await join(chat, into, saved));
      if (until && until > Date.now()) runnerOf(into.id)?.send({ kind: 'set', until, more: more ?? null });
      return;
    }
    const command = refusedCheck ? undefined : (check ?? undefined);
    const what = { ...how, spec, title, plan: slug, features, check: command, refusedCheck, settled };
    chat.system(startedLine(await start(chat, what)));
  } catch (err) {
    giveBack();
    throw err;
  }
}

const planAsk = (request: string, auto: boolean) =>
  auto
    ? `Plan this build with write_plan. It starts by itself once the plan is written: ${request}`
    : `Talk this build through with me, then plan it with write_plan. I start it with Build all: ${request}`;

// /build typed in a chat. A spec you name is approved as it is, its check command too.
export async function typedBuild(chat: AgentSession, text: string, args: BuildArgs | 'usage', id: string) {
  if (args !== 'usage' && args.request) {
    const { auto, helpers, more } = args;
    chat.plans.next = { auto, helpers, more, until: args.until ? untilAt(args.until) : undefined };
    return chat.prompt(planAsk(args.request, auto), id);
  }
  chat.pushEvent({ id, kind: 'user', text, at: Date.now() });
  if (args === 'usage') return chat.system(BUILD_USAGE);
  try {
    if (!args.spec) return await change(chat, args);
    const until = args.until ? untilAt(args.until) : undefined;
    const check = finalCheck(await readFile(specFile({ cwd: chat.cwd, spec: args.spec }), 'utf8')).command;
    chat.system(
      startedLine(
        await start(chat, {
          spec: args.spec,
          until,
          ...(args.more && { more: morePrompt() }),
          auto: args.auto,
          helpers: args.helpers,
          check,
        }),
      ),
    );
  } catch (err) {
    return chat.system(`Build not started: ${errText(err)}`, true);
  }
  // A chat is saved with its first turn, and the build has to find it again.
  if (!chat.state.session.sessionId)
    chat.enqueue(
      `I started a build of ${args.spec}, which runs beside this chat. Say so in one line.`,
      undefined,
      true,
    );
}

async function change(chat: AgentSession, { until, helpers, more }: BuildArgs) {
  const b = buildOf(runs.activeFor(chat.id)?.id ?? '');
  if (!b) return chat.system(BUILD_USAGE);
  await act(chat, b.id, {
    op: 'set',
    helpers,
    ...(until && { until }),
    ...(more && { more: morePrompt(readPlan(b.home, b.plan ?? '')?.plan) }),
  });
  if (helpers !== undefined) chat.system(`${b.title}: runs up to ${plural(Math.max(1, helpers), 'task')} at once`);
  if (until) chat.system(`${b.title}${stopWords(until, buildOf(b.id)?.build.more).replace(',', ':')}`);
}

// Every build of the chat, oldest first, those from before a /clear too.
export async function buildsOf(chat: AgentSession) {
  const { sessionId } = chat.state.session;
  const root = sessionId && (await rootOf(sessionId));
  const mine = await Promise.all(
    allBuilds().map(
      async (b) => runs.get(b.id)?.chatId === chat.id || (root && b.chat && (await rootOf(b.chat)) === root),
    ),
  );
  return allBuilds().filter((_, i) => mine[i]);
}

async function pick(chat: AgentSession, id?: string) {
  const all = await buildsOf(chat);
  const goesOn = all.find((b) => !isOver(b) && b.build.status !== 'waiting');
  const b = id ? all.find((x) => x.id === id) : (goesOn ?? all.at(-1));
  if (id && !b) throw new Error('This chat has no such build');
  return { all, b };
}

export async function view(chat: AgentSession, id?: string): Promise<BuildView | null> {
  const { all, b } = await pick(chat, id);
  if (!b) return null;
  const full = weekFull(b.account ?? chat.driver.account);
  const seen = viewOf(b, all, requestsOf(b.id), { now: Date.now(), full });
  const texts = taskTexts(await readFile(specFile(b), 'utf8').catch(() => ''));
  const tasks = seen.tasks.map((t) => {
    const { subtasks, ...text } = texts[t.n - 1] ?? {};
    const { step, ticked } = b.build.tasks[t.n - 1];
    const own = subtasks?.map((s, i) => ({ ...s, done: step === 'done' || Boolean(ticked?.includes(i + 1)) }));
    return { ...t, ...text, ...(own && { subtasks: own }) };
  });
  const v = { ...seen, tasks };
  return v.until && !isOver(b) && (await onBattery()) ? { ...v, battery: true } : v;
}

export const history = async (chat: AgentSession, id?: string) => (await pick(chat, id)).b?.build.history ?? [];

export async function transcript(
  chat: AgentSession,
  id: string | undefined,
  o: { task: number; try?: number; before?: string; limit?: number },
): Promise<BuildTranscript> {
  const { b } = await pick(chat, id);
  const tries = b && everyTask(b.build).find((t) => t.n === o.task)?.tries;
  const at = o.try === undefined ? tries?.at(-1) : tries?.find((t) => t.n === o.try);
  if (!b || !at) throw new Error('Nothing has run for this task yet');
  const open = sessionsOf(b.id).find(({ s, task }) => task === o.task && s.state.session.sessionId === at.session);
  const page = (events: ChatEvent[]) => ({
    ...pageBefore(events, o.before ?? '', o.limit),
    ...(at.session && { session: at.session }),
  });
  if (open) return page(open.s.state.events);
  const events = at.session && (await strategyOf(at.session).transcripts.read(at.session));
  if (!events) throw new Error('That session has no saved transcript');
  return page(events);
}

export async function act(chat: AgentSession, id: string | undefined, a: BuildAct) {
  const { b } = await pick(chat, id);
  if (!b) throw new Error('This chat has no build');
  showBuild(b, { chatId: chat.id, sessionId: b.chat });
  const runner = runnerOf(b.id) as BuildRunner;
  // Good, Leave it, Leave it out and Remove start nothing.
  const quiet = ['good', 'set_aside', 'remove'].includes(a.op) || (a.op === 'problem' && !a.again);
  const wakes = !quiet && b.build.status === 'done';
  if ((wakes || a.op === 'remove') && anotherRuns(b.id)) throw new Error('Another build of this chat runs now');
  const week = weekUsed(b.account ?? chat.driver.account);
  const asksWork = a.op === 'send_back' || (a.op === 'problem' && a.again) || a.op === 'build_rest' || wakes;
  if (asksWork && week >= BUILD_CAP_PCT) throw new Error(`Weekly usage is ${week}%, so nothing more is built`);
  return apply(runner, a);
}

// A screen you can look at and that is not being built again already.
function builtScreen(runner: BuildRunner, id: string) {
  const s = runner.state.screens?.find((x) => x.id === id);
  if (!s) throw new Error('The build has no such screen');
  if (isRemoved(featureOfScreen(runner.state, s))) throw new Error('You removed this feature');
  if (s.back) throw new Error(`${s.name} is being built again already`);
  if (!s.shot && !s.compared) throw new Error(`${s.name} is not built yet`);
  return s;
}

function sendBack(runner: BuildRunner, { screen, text }: Extract<BuildAct, { op: 'send_back' }>) {
  const s = builtScreen(runner, screen);
  if (runner.state.status === 'stopped') throw new Error('The build was stopped');
  const note = text.trim();
  if (!note && !s.compared?.differences.length) throw new Error('Say what to change on this screen');
  return runner.send({ kind: 'send_back', screen, note });
}

function openTask(runner: BuildRunner, n: number) {
  const step = runner.state.steps?.find((x) => x.n === n && x.step === 'blocked');
  const t = step ?? runner.state.tasks.find((x) => x.n === n);
  if (!t) throw new Error(`The build has no task ${n}`);
  if (runner.state.status === 'stopped') throw new Error('The build was stopped');
  if (t.step === 'done') throw new Error(`Task ${n} is done already`);
  return t;
}

const open = (runner: BuildRunner) => {
  const { status } = runner.state;
  if (status === 'done' || status === 'stopped') throw new Error('The build has ended');
  return status;
};

function apply(runner: BuildRunner, a: BuildAct): unknown {
  switch (a.op) {
    case 'answer':
      if (!['blocked', 'aside'].includes(openTask(runner, a.task).step))
        throw new Error('Its question is already answered');
      return runner.send({ kind: 'answer', task: a.task, text: a.text });
    case 'message':
      openTask(runner, a.task);
      return runner.send({ kind: 'message', task: a.task, text: a.text });
    case 'check': {
      const { ask } = runner.state;
      if (!ask || ask.line !== a.line) throw new Error('That question is no longer open');
      return runner.send({ kind: 'check_answer', line: a.line, run: a.run });
    }
    case 'good':
      builtScreen(runner, a.screen);
      return runner.send({ kind: 'accept', screen: a.screen });
    case 'send_back':
      return sendBack(runner, a);
    case 'problem':
      for (const e of answerProblem(runner.state, a)) runner.send(e);
      return;
    case 'set_aside':
      return setAside(runner, a);
    case 'remove':
      return remove(runner, a.feature);
    case 'build_rest':
      if (runner.state.status === 'stopped') throw new Error('The build was stopped');
      if (!hasRest(runner.state)) throw new Error('Nothing is left that can be built');
      return runner.send({ kind: 'build_rest' });
    case 'start_over':
      if (openTask(runner, a.task).kind) throw new Error('The build runs this step by itself');
      return runner.send({ kind: 'start_over', task: a.task });
    case 'add':
      return runner.add(a.text, a.files);
    case 'add_feature':
      return addFeature(runner, a);
    case 'pause':
      return pause(runner, a);
    case 'resume':
      return resume(runner, a.feature);
    case 'stop':
      return runner.send({ kind: 'stop' });
    case 'set':
      return set(runner, a);
  }
}

function addFeature(runner: BuildRunner, { name, text, tasks }: Extract<BuildAct, { op: 'add_feature' }>) {
  const title = oneLine(name);
  const about = oneLine(text);
  const lines = tasks.map((t) => {
    const files = t.files?.length ? [`  Files: ${t.files.map((f) => `\`${f}\``).join(', ')}`] : [];
    return [oneLine(t.text), ...files, `  Feature: ${title}. ${about}`].join('\n');
  });
  return runner.addFeatures(() => ({ features: [{ id: idOf(title), name: title, text: about, tasks: lines }] }));
}

function featureOf(runner: BuildRunner, id: string) {
  open(runner);
  const f = runner.state.features.find((x) => x.id === id);
  if (!f) throw new Error('The build has no such feature');
  if (isDone(runner.state, f)) throw new Error('This feature is finished');
  return { paused: stateOf(runner.state, f) === 'paused' };
}

function pause(runner: BuildRunner, { now, feature }: Extract<BuildAct, { op: 'pause' }>) {
  if (!feature) {
    if (!['running', 'pausing'].includes(open(runner))) throw new Error('The build does not run now');
    return runner.send({ kind: 'pause', afterTask: !now });
  }
  if (featureOf(runner, feature).paused) throw new Error('This feature is paused already');
  return runner.send({ kind: 'pause', afterTask: false, feature });
}

function resume(runner: BuildRunner, feature?: string) {
  if (!feature) {
    if (open(runner) === 'waiting') throw new Error('The build before it goes first');
    return runner.send({ kind: 'resume' });
  }
  if (!featureOf(runner, feature).paused) throw new Error('This feature is not paused');
  return runner.send({ kind: 'resume', feature });
}

function leaveOut(runner: BuildRunner, feature: string) {
  const { status, features, tasks } = runner.state;
  const f = features.find((x) => x.id === feature);
  if (!f) throw new Error('The build has no such feature');
  if (status === 'stopped') throw new Error('The build was stopped');
  const own = f.tasks;
  if (
    !(f.found?.plan && !f.found.out) &&
    !tasks.some((t) => own.includes(t.n) && t.step !== 'done' && t.step !== 'aside')
  )
    throw new Error('Nothing of this feature is left to build');
  return runner.send({ kind: 'leave_out', feature });
}

function remove(runner: BuildRunner, feature: string) {
  const b = runner.state;
  const f = b.features.find((x) => x.id === feature);
  if (!f) throw new Error('The build has no such feature');
  if (!f.found || f.found.plan) throw new Error('Only a change the build found and made by itself can be removed');
  if (f.found.out) throw new Error('You removed this feature already');
  if (stateOf(b, f) !== 'done') throw new Error('This feature is not finished');
  // Its agents have the branch as it is now.
  if (b.lane || everyTask(b).some((t) => t.step === 'build' && t.agent !== 'off'))
    throw new Error('The build is working. Pause it, or remove this once it has ended');
  return runner.takeOut(feature);
}

function setAside(runner: BuildRunner, { task, feature }: Extract<BuildAct, { op: 'set_aside' }>) {
  if (feature) return leaveOut(runner, feature);
  if (!task) throw new Error('Name a task or a feature');
  if (openTask(runner, task).step === 'aside') throw new Error(`Task ${task} is set aside already`);
  if (runner.state.lane?.task === task) throw new Error(`Task ${task} is being merged right now`);
  return runner.send({ kind: 'set_aside', task });
}

function set(runner: BuildRunner, { helpers, until, more }: Extract<BuildAct, { op: 'set' }>) {
  open(runner);
  if (helpers !== undefined) runner.setHelpers(helpers);
  if (until === undefined && more === undefined) return;
  runner.send({ kind: 'set', until: until ? untilAt(until) : (until as null | undefined), more });
}

// The buttons today's apps have for a run. True when it is a build on the engine.
export async function controlRun(chat: AgentSession, run: string, op: RunOp) {
  if (!runs.get(run)?.engine) return false;
  await act(chat, run, { op });
  return true;
}

// A typed request to pause. What comes after it goes to the chat too.
export function typedPause(chat: AgentSession, text: string, { after, more }: PauseRequest, id: string) {
  const b = buildOf(runs.activeFor(chat.id)?.id ?? '');
  if (!b || !['running', 'pausing'].includes(b.build.status)) return false;
  if (!more) chat.pushEvent({ id, kind: 'user', text, at: Date.now() });
  void act(chat, b.id, { op: 'pause', now: !after }).then(
    () => chat.system(`${b.title}: ${after ? 'pauses after the tasks that run' : 'paused'}`),
    (err) => chat.system(`Not paused: ${errText(err)}`, true),
  );
  if (!after) void chat.interrupt();
  if (more) void chat.prompt(text, id).catch((err) => chat.unsent(`Not sent: ${errText(err)}`, id));
  return true;
}

// A message typed in a task's session goes through its build, which knows then that the task has it.
const passed = new Set<string>();
export function toTask(s: AgentSession, text: string, id?: string) {
  const at = taskOf(s.id);
  const runner = at && runnerOf(at.build);
  if (!runner) throw new Error('The build of this task has ended');
  if (id && passed.has(id)) return;
  if (id) passed.add(id);
  apply(runner, { op: 'message', task: at.task, text });
}

export const stopBuild = (id: string) => runnerOf(id)?.send({ kind: 'stop' });

// The newest build of the chat as the task list of today's apps, on the engine or not.
export function flow(chat: AgentSession) {
  const run =
    runs.activeFor(chat.id) ??
    runs
      .list()
      .filter((r) => r.kind === 'build' && r.chatId === chat.id && r.spec)
      .at(-1);
  const b = run?.engine && buildOf(run.id);
  return b ? flowOf(b) : chat.build.flow(runningAgents(chat));
}

// A chat that opens takes back its builds, their lines and the requests that wait.
export async function takeBuilds(chat: AgentSession) {
  if (!chat.state.session.sessionId) return;
  for (const b of await buildsOf(chat)) {
    runs.own(b.id, chat.id);
    chat.log.weave(linesOf(b));
    for (const { s, task } of sessionsOf(b.id)) shareRequests(chat, s, task);
  }
}

// The first session of a chat that started its build before it had one.
export function nameChat(chat: AgentSession, sessionId: string) {
  for (const b of allBuilds()) {
    if (b.chat || runs.get(b.id)?.chatId !== chat.id) continue;
    runnerOf(b.id)?.setChat(sessionId);
    void linkBuild(b.home, b.spec, sessionId);
  }
}

function stateText(v: BuildView) {
  const tasks = v.tasks.map((t) => {
    const more = [t.needs?.text ?? t.notBuilt?.why, t.why, t.state === 'done' && t.works].filter(Boolean).join(' ');
    return `Task ${t.n} (${t.state}): ${t.text}${more ? `. ${more}` : ''}`;
  });
  const features = v.parts
    .filter((p) => p.name)
    .map((p) => {
      const { why, plan } = p.found ?? {};
      const state = plan ? 'only a plan' : p.state;
      return `Feature ${p.id} (${state}): ${p.name}${why ? `. The build found it by itself: ${why}` : ''}`;
    });
  const others = v.builds.filter((b) => b.id !== v.id).map((b) => `Other build ${b.id} (${b.state}): ${b.title}`);
  const ask = v.ask
    ? [`Waits for the user: ${v.ask.needs.text} ${v.ask.needs.example ?? ''} Only they can answer that, in the app.`]
    : [];
  const requests = v.questions.flatMap((q) =>
    q.kind === 'request'
      ? [
          `Task ${q.task} waits for the user: ${q.needs.text} ${q.needs.command ?? ''} Only they can answer that, in the app.`,
        ]
      : [],
  );
  const screens = v.screens.map((s) => {
    const is = s.back ? 'is built again' : s.accepted ? 'the user finds it good' : s.real ? 'built' : 'not built yet';
    return `Screen ${s.id}, ${s.name}: ${[is, ...(s.compared?.differences.map((d) => d.text) ?? [])].join('. ')}`;
  });
  const { left = [], unchecked = [], findings = [] } = v.result ?? {};
  const end = [
    ...left.map((l) => `Left for the user: ${l.title}. ${l.detail ?? ''}`),
    ...unchecked.map((u) => `Not checked: ${u}`),
    ...findings.map((f) => `Open problem: ${f.text}`),
  ];
  return [
    `${v.title}, build ${v.id}, ${v.state}. ${v.now}.`,
    ...(v.why ? [v.why] : []),
    ...ask,
    ...requests,
    ...features,
    ...tasks,
    ...screens,
    ...end,
    ...others,
  ].join('\n');
}

// What the chat's agent can do with its builds.
export const chatBuilds = (chat: AgentSession): ChatBuilds => ({
  async start({ spec, until, more, auto, helpers }) {
    if (!isSpecPath(spec) || path.isAbsolute(path.relative(chat.cwd, path.resolve(chat.cwd, spec))))
      throw new Error(`${spec} is no spec of this project`);
    const rel = path.relative(chat.cwd, path.resolve(chat.cwd, spec));
    if (rel.startsWith('..')) throw new Error('That spec is in another project. Its build starts in a chat there');
    // You have not seen the check command, so the build asks you before it runs one.
    const id = await start(chat, { spec: rel, auto, helpers, more, until: until ? untilAt(until) : undefined });
    return startedLine(id);
  },
  async state(build) {
    const v = await view(chat, build);
    return v ? stateText(v) : 'This chat has no build.';
  },
  async act(build, a) {
    await act(chat, build, a);
    const v = await view(chat, build);
    return `Done. ${v?.now ?? ''}`;
  },
});

export async function buildOp(chat: AgentSession, { run, ...req }: { run?: string } & BuildAsk) {
  if (req.ask === 'transcript') return transcript(chat, run, req);
  if (req.ask === 'design') {
    const { b } = await pick(chat, run);
    if (!b?.design) throw new Error('This build has no design');
    return { cwd: b.home, slug: b.design };
  }
  if (req.ask !== 'act') return req.ask === 'view' ? view(chat, run) : history(chat, run);
  await act(chat, run, req.act);
  return null;
}
