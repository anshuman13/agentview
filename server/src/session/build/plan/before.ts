import { createHash } from 'node:crypto';
import { buildOrder, type PlanTask } from '../../../../../shared/build/plan/plan.js';
import type { BuildNeeds, BuildNightQuestion } from '../../../../../shared/protocol.js';
import type { Settled } from '../engine/settled.js';
import type { SavedPlan } from './planFiles.js';

// What could stop a build at night, asked before it starts: a new check command, the commands its tasks name as needing
// your permission, and what the plan leaves for you to decide.

const RUN = 'Run it';
const NO_CHECK = 'Run no check';
const ALLOW = 'Allow';
const DENY = 'Deny';

// A changed question or command has another id, so an answer never counts for something you did not see.
const idOf = (kind: string, ...what: unknown[]) =>
  `${kind}-${createHash('sha256').update(JSON.stringify(what)).digest('hex').slice(0, 16)}`;
const checkId = (check: string | null) => idOf('check', check);
const commandId = (t: PlanTask, command: string) => idOf('command', t.id, command);
type Asks = NonNullable<PlanTask['questions']>[number];
const questionId = (t: PlanTask, q: Asks) => idOf('question', t.id, q.question, q.answers);

const checkNeeds = (check: string): BuildNeeds => ({
  text: 'May the build run this check command on finished work?',
  example: 'No build of this project has run it before.',
  command: check,
  answers: [
    { text: RUN, result: 'It runs after each task and feature' },
    { text: NO_CHECK, result: 'Features are built without a check' },
  ],
});

const commandNeeds = ({ command, why }: NonNullable<PlanTask['commands']>[number]): BuildNeeds => ({
  text: 'Can it run this command tonight?',
  example: why,
  command,
  answers: [
    { text: ALLOW, result: 'This task may run exactly this command' },
    { text: DENY, result: 'The task goes on without it' },
  ],
});

// All of them in the order to ask, answered or not. newCheck: no build of the project has run its check command.
function everyQuestion(saved: SavedPlan, newCheck: boolean): BuildNightQuestion[] {
  const { plan } = saved;
  const order = buildOrder(plan).map((t, i) => ({
    t,
    at: { task: i + 1, part: plan.parts.find((p) => p.tasks.includes(t))?.id ?? '' },
  }));
  // A build that goes on keeps its own check command.
  return [
    ...(newCheck && plan.check && !saved.joins
      ? [{ id: checkId(plan.check), kind: 'check' as const, needs: checkNeeds(plan.check) }]
      : []),
    ...order.flatMap(({ t, at }) =>
      (t.commands ?? []).map((c) => ({
        id: commandId(t, c.command),
        kind: 'command' as const,
        ...at,
        needs: commandNeeds(c),
      })),
    ),
    ...order.flatMap(({ t, at }) =>
      (t.questions ?? []).map((q) => ({
        id: questionId(t, q),
        kind: 'question' as const,
        ...at,
        needs: { text: q.question, answers: q.answers.map((a) => ({ text: a.answer, result: a.result })) },
      })),
    ),
  ];
}

export const beforeNight = (saved: SavedPlan, newCheck: boolean) =>
  saved.started ? [] : everyQuestion(saved, newCheck).filter((q) => saved.settled?.[q.id] === undefined);

// Your answer to one of them. A question also takes one in your own words.
export function settle(saved: SavedPlan, newCheck: boolean, id: string, answer: string) {
  const q = everyQuestion(saved, newCheck).find((x) => x.id === id);
  if (!q) throw new Error('This plan no longer asks that');
  const text = answer.trim();
  if (!text || (q.kind !== 'question' && !q.needs.answers?.some((a) => a.text === text)))
    throw new Error('That is not an answer to this question');
  saved.settled = { ...saved.settled, [id]: text };
}

export const refusesCheck = ({ plan, settled }: SavedPlan) => settled?.[checkId(plan.check)] === NO_CHECK;

// What each task may run and what you decided for it, by its place in the plan.
export function settledTasks({ plan, settled = {} }: SavedPlan): Record<number, Settled> {
  return Object.fromEntries(
    buildOrder(plan).flatMap((t, i) => {
      const commands = (t.commands ?? []).flatMap(({ command }) => {
        const said = settled[commandId(t, command)];
        return said ? [{ command, allow: said === ALLOW }] : [];
      });
      const questions = (t.questions ?? []).map((q) => ({ question: q.question, answer: settled[questionId(t, q)] }));
      return commands.length || questions.length ? [[i + 1, { commands, questions }]] : [];
    }),
  );
}
