import type { BuildAct, BuildProblem } from '../../../../../shared/protocol.js';
import { featureOfScreen, isRemoved } from './features.js';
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

type Fix =
  | Pick<Extract<BuildEvent, { kind: 'send_back' }>, 'kind' | 'screen' | 'note'>
  | Pick<Extract<BuildEvent, { kind: 'accept' }>, 'kind' | 'screen'>
  | Pick<Extract<BuildEvent, { kind: 'finding' }>, 'kind' | 'task' | 'place' | 'again'>;
type Open = { feature?: string; texts: string[]; serious: boolean; answer: (again: boolean) => Fix };

// Each screen that differs and each finding that has no fix, without those of what you removed.
function openOnes(b: Build): Open[] {
  const removed = (id?: string) => isRemoved(b.features.find((f) => f.id === id));
  const screens = (b.screens ?? []).flatMap((s): Open[] => {
    const feature = featureOfScreen(b, s)?.id;
    if (s.accepted || s.back || !s.compared?.differences.length || removed(feature)) return [];
    const answer = (again: boolean): Fix =>
      again ? { kind: 'send_back', screen: s.id, note: '' } : { kind: 'accept', screen: s.id };
    return [{ feature, texts: s.compared.differences.map((d) => d.text), serious: true, answer }];
  });
  const found = (b.steps ?? []).flatMap(({ n, feature, out }) =>
    (out?.findings ?? []).flatMap((f, place): Open[] => {
      if ((f.task && !changedNothing(b, f.task)) || f.left || removed(feature)) return [];
      const answer = (again: boolean): Fix => ({ kind: 'finding', task: n, place, again });
      return [{ feature, texts: [f.text], serious: f.serious, answer }];
    }),
  );
  return [...screens, ...found];
}

const idOf = (feature = '') => `feature-${feature}`;

// One per feature with all that is wrong there, once the build is over. While it goes on, its agents fix what they find
// and you are not asked.
export function problemsOf(b: Build): BuildProblem[] {
  if (b.status !== 'done' && b.status !== 'stopped') return [];
  const open = openOnes(b);
  return [...new Set(open.map((o) => o.feature))].map((feature) => {
    const all = open.filter((o) => o.feature === feature);
    return {
      id: idOf(feature),
      texts: all.flatMap((o) => o.texts),
      serious: all.some((o) => o.serious),
      ...(feature && { feature }),
    };
  });
}

// What your answer to one of them does.
export function answerProblem(b: Build, { id, again }: Extract<BuildAct, { op: 'problem' }>): Fix[] {
  if (!problemsOf(b).some((p) => p.id === id)) throw new Error('That problem is no longer open');
  if (again && b.status === 'stopped') throw new Error('The build was stopped');
  return openOnes(b)
    .filter((o) => idOf(o.feature) === id)
    .map((o) => o.answer(again));
}
