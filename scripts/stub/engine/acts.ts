// What a press on the build page does on the stub, with the refusals of server/src/host/builds.ts.
import { untilAt } from '../../../shared/build/build';
import { hasRest } from '../../../server/src/session/build/engine/notBuilt';
import { answerProblem } from '../../../server/src/session/build/engine/problems';
import { isOver } from '../../../server/src/session/build/engine/view';
import type { BuildAct } from '../../../shared/protocol';
import type { PlayedBuild } from './play';

const refuse = (why: string): never => {
  throw new Error(why);
};

function openTask({ b: { build } }: PlayedBuild, n: number) {
  const t = build.steps?.find((x) => x.n === n && x.step === 'blocked') ?? build.tasks.find((x) => x.n === n);
  if (!t) return refuse(`The build has no task ${n}`);
  if (build.status === 'stopped') refuse('The build was stopped');
  if (t.step === 'done') refuse(`Task ${n} is done already`);
  return t;
}

function builtScreen({ b }: PlayedBuild, id: string) {
  const s = b.build.screens?.find((x) => x.id === id);
  if (!s) return refuse('The build has no such screen');
  if (s.back) refuse(`${s.name} is being built again already`);
  if (!s.shot && !s.compared) refuse(`${s.name} is not built yet`);
  return s;
}

function sendBack(p: PlayedBuild, screen: string, text: string) {
  const s = builtScreen(p, screen);
  if (p.b.build.status === 'stopped') refuse('The build was stopped');
  const note = text.trim();
  if (!note && !s.compared?.differences.length) refuse('Say what to change on this screen');
  p.send({ kind: 'send_back', screen, note });
}

function steer(p: PlayedBuild, a: Extract<BuildAct, { op: 'pause' | 'resume' | 'set' }>) {
  const { status } = p.b.build;
  if (isOver(p.b)) refuse('The build has ended');
  if (a.op === 'pause') {
    if (status !== 'running' && status !== 'pausing') refuse('The build does not run now');
    return p.send({ kind: 'pause', afterTask: !a.now && !a.feature, feature: a.feature });
  }
  if (a.op === 'resume') return p.send({ kind: 'resume', feature: a.feature });
  if (a.helpers !== undefined) {
    p.b = { ...p.b, helpers: a.helpers };
    p.send({ kind: 'set', atOnce: Math.max(1, a.helpers) });
  }
  if (a.until !== undefined) p.send({ kind: 'set', until: a.until === null ? null : untilAt(a.until) });
  if (a.more !== undefined) p.send({ kind: 'set', more: a.more });
}

export function act(p: PlayedBuild, a: BuildAct) {
  switch (a.op) {
    case 'answer':
      if (!['blocked', 'aside'].includes(openTask(p, a.task).step)) refuse('Its question is already answered');
      return p.send({ kind: 'answer', task: a.task, text: a.text });
    case 'message':
      openTask(p, a.task);
      return p.send({ kind: 'message', task: a.task, text: a.text });
    // No build of the stub asks about its check command.
    case 'check':
      return refuse('That question is no longer open');
    case 'good':
      builtScreen(p, a.screen);
      return p.send({ kind: 'accept', screen: a.screen });
    case 'send_back':
      return sendBack(p, a.screen, a.text);
    case 'problem':
      return p.send(answerProblem(p.b.build, a));
    case 'remove':
      return p.send({ kind: 'removed', feature: a.feature });
    case 'set_aside':
      if (a.feature) return p.send({ kind: 'leave_out', feature: a.feature });
      if (!a.task) return refuse('Name a task or a feature');
      if (openTask(p, a.task).step === 'aside') refuse(`Task ${a.task} is set aside already`);
      return p.send({ kind: 'set_aside', task: a.task });
    case 'build_rest':
      if (!hasRest(p.b.build)) refuse('Nothing is left that can be built');
      return p.send({ kind: 'build_rest' });
    case 'start_over':
      if (openTask(p, a.task).kind) refuse('The build runs this step by itself');
      return p.send({ kind: 'start_over', task: a.task });
    case 'add':
      if (p.b.build.status === 'stopped') refuse('The build has stopped');
      return p.addTask(a.text, a.files);
    case 'add_feature':
      return refuse('The stub adds no features');
    case 'stop':
      return p.send({ kind: 'stop' });
    default:
      return steer(p, a);
  }
}
