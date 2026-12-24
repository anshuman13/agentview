import type { BuildNeeds, BuildQuestion, PendingRequest } from '../../../../../shared/protocol.js';
import { everyTask } from './draft.js';
import type { Build } from './types.js';

// What a build waits for you with, all in the shape of a blocked task's question.

type Permission = Extract<PendingRequest, { kind: 'permission' }>;

export const requestText = (r: PendingRequest) =>
  r.kind === 'permission' ? r.title : (r.questions[0]?.question ?? 'It has a question');

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

// Whole, as the tool gets it: a long command or edit is never cut.
function inputOf({ input }: Permission) {
  if (typeof input.command === 'string') return input.command;
  const values = Object.values(input);
  if (values.length === 1 && typeof values[0] === 'string') return values[0];
  return values.length ? JSON.stringify(input, null, 2) : undefined;
}

function permission(r: Permission): BuildNeeds {
  const runs = typeof r.input.command === 'string';
  const command = inputOf(r);
  return {
    text: runs ? 'Can it run this command?' : 'Can it do this?',
    example: (runs && str(r.input.description)) || (runs && r.detail) || r.title,
    ...(command && { command }),
    answers: [
      { text: 'Allow', result: runs ? 'It runs this once' : 'It does this once' },
      { text: 'Deny', result: 'The task goes on without it' },
    ],
  };
}

// Several questions at once, or one with several answers, are answered in the chat's own card.
function needsOf(r: PendingRequest): BuildNeeds {
  if (r.kind === 'permission') return permission(r);
  const [q, ...more] = r.questions;
  if (!q || more.length || q.multiSelect)
    return { text: r.questions.map((x) => x.question).join('\n') || requestText(r) };
  const answers = q.options.map((o) => ({ text: o.label, result: o.description }));
  return { text: q.question, ...(answers.length && { answers }) };
}

// requests: the first request each task's agent waits with, by the task.
export function questionsOf(b: Build, requests: Record<number, PendingRequest>): BuildQuestion[] {
  if (b.status === 'stopped') return [];
  const check: BuildQuestion[] = b.ask
    ? [{ kind: 'check', ...(b.ask.line && { line: b.ask.line }), needs: b.ask.needs }]
    : [];
  const rest = everyTask(b).flatMap((t): BuildQuestion[] => {
    const r = requests[t.n];
    if (r) return [{ kind: 'request', task: t.n, request: r.id, needs: needsOf(r) }];
    if (t.step !== 'blocked' || !t.needs) return [];
    return [{ kind: t.kind ? 'step' : 'task', task: t.n, needs: t.needs }];
  });
  return [...check, ...rest];
}
