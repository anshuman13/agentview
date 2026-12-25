import type { BuildAct, BuildProblem } from '../../../../../shared/protocol.js';
import { featureOfScreen, isRemoved, stateOf } from './features.js';
import type { Build, BuildEvent, EngineScreen, EngineTask } from './types.js';

// What the review could not get fixed, and which task a fix is about.

// The last task that made the screen, apart from the fixes.
function madeBy(b: Build, s: EngineScreen, feature?: string) {
  const own = b.features.find((f) => f.id === feature)?.tasks;
  return b.tasks.filter((t) => s.tasks.includes(t.n) && !t.fix && (!own || own.includes(t.n))).at(-1)?.n;
}

// The task whose screen this one mends. None when another feature made the screen.
export function homeOf(b: Build, t: EngineTask) {
  const s = b.screens?.find((x) => x.id === t.back);
  return s && madeBy(b, s, b.features.find((f) => f.tasks.includes(t.n))?.id);
}

// Whether the last fix of a finding is over without a change, so its problem is still there.
export function changedNothing(b: Build, fix: string) {
  const last = b.tasks.filter((t) => t.text === fix).at(-1);
  return last?.step === 'done' && !last.commits.length;
}

const SCREEN = 'screen-';

// Those of the features that are done, or of all once the build has ended, without what you removed. A review's finding that has a task is mended
// there unless that changed nothing, or stands under what is not built.
export function problemsOf(b: Build): BuildProblem[] {
  const over = b.status === 'done' || b.status === 'stopped';
  const isOpen = (id?: string) => {
    const f = b.features.find((x) => x.id === id);
    return !isRemoved(f) && (over || (f !== undefined && stateOf(b, f) === 'done'));
  };
  const screens = (b.screens ?? []).flatMap((s): BuildProblem[] => {
    const feature = featureOfScreen(b, s)?.id;
    if (s.accepted || s.back || !s.compared?.differences.length || !isOpen(feature)) return [];
    const task = madeBy(b, s, feature);
    const texts = s.compared.differences.map((d) => d.text);
    return [{ id: `${SCREEN}${s.id}`, texts, serious: true, ...(feature && { feature }), ...(task && { task }) }];
  });
  const found = (b.steps ?? []).flatMap(({ n, feature, out }) =>
    (out?.findings ?? []).flatMap((f, i): BuildProblem[] =>
      (f.task && !changedNothing(b, f.task)) || f.left || !isOpen(feature)
        ? []
        : [{ id: `${n}-${i}`, texts: [f.text], serious: f.serious, ...(feature && { feature }) }],
    ),
  );
  return [...screens, ...found].sort((x, y) => Number(y.serious) - Number(x.serious));
}

// What your answer to one of them does.
export function answerProblem(b: Build, { id, again }: Extract<BuildAct, { op: 'problem' }>): Answered {
  if (!problemsOf(b).some((p) => p.id === id)) throw new Error('That problem is no longer open');
  if (again && b.status === 'stopped') throw new Error('The build was stopped');
  if (id.startsWith(SCREEN)) {
    const screen = id.slice(SCREEN.length);
    return again ? { kind: 'send_back', screen, note: '' } : { kind: 'accept', screen };
  }
  const [task = 0, place = 0] = id.split('-').map(Number);
  return { kind: 'finding', task, place, again };
}

type Answered =
  | Pick<Extract<BuildEvent, { kind: 'send_back' }>, 'kind' | 'screen' | 'note'>
  | Pick<Extract<BuildEvent, { kind: 'accept' }>, 'kind' | 'screen'>
  | Pick<Extract<BuildEvent, { kind: 'finding' }>, 'kind' | 'task' | 'place' | 'again'>;
