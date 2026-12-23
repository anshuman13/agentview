// What the agent of a build's task did, for GET /api/build/run/task. A task that runs ends in an open step, and
// "Approve and refuse" has more events than one page.
import { pageBefore } from '../../../server/src/session/eventLog';
import { everyTask } from '../../../server/src/session/build/engine/draft';
import type { EngineBuild } from '../../../server/src/session/build/engine/runner';
import type { EngineTask } from '../../../server/src/session/build/engine/types';
import type { BuildTranscript, ChatEvent } from '../../../shared/protocol';

type Step = [tool: string, input: Record<string, unknown>, output: string];
const read = (file: string): Step => ['Read', { file_path: `/demo-shop/${file}` }, 'export {};\n'];
const edit = (file: string, from: string, to: string): Step => [
  'Edit',
  { file_path: `/demo-shop/${file}`, old_string: from, new_string: to },
  'The file has been updated.',
];
const run = (command: string, description: string, output: string): Step => ['Bash', { command, description }, output];
const todos = (...items: [string, 'completed' | 'in_progress' | 'pending'][]): Step => [
  'TodoWrite',
  { todos: items.map(([content, status]) => ({ content, activeForm: content, status })) },
  'The list has been updated.',
];

const ERRORS: (Step | string)[] = [
  read('src/refund/form.tsx'),
  read('src/refund/form.test.ts'),
  todos(['No item picked', 'in_progress'], ['No reason picked', 'pending'], ['Sending failed, try again', 'pending']),
  'The form has three things that can go wrong. I start with a test for each.',
  edit('src/refund/form.test.ts', '', "test('says that no item is picked', () => {});"),
  edit('src/refund/form.tsx', 'send(items);', "if (!items.length) return say('Pick at least one item');\nsend(items);"),
  edit('src/refund/form.tsx', 'send(items);', "if (!reason) return say('Say what went wrong');\nsend(items);"),
  todos(['No item picked', 'completed'], ['No reason picked', 'completed'], ['Sending failed, try again', 'pending']),
  run('bun test src/refund', 'Run the tests of the form', '11 pass, 1 fail\n(fail) keeps the text when sending fails'),
  'Two of the three messages work. The last test fails, as expected before the fix.',
];
// The orders it tried by hand, one after the other.
const TRIED = Array.from({ length: 90 }, (_, i) =>
  run(`bun scripts/refund.ts --order ${1001 + i} --twice`, `Approve order ${1001 + i} twice`, 'paid 1, skipped 1'),
);
const APPROVE: (Step | string)[] = [
  read('src/staff/answer.ts'),
  read('src/payments/refund.ts'),
  edit('src/staff/answer.ts', 'return null;', 'return pay(refund, { key: refund.id });'),
  'Approve pays the money back. I press it twice on every test order to see that each one pays once.',
  ...TRIED,
  'All 90 orders paid once.',
];

const LIVE: Record<string, { did: (Step | string)[]; open: Step }> = {
  'Error messages': { did: ERRORS, open: edit('src/refund/form.tsx', 'await send(items);', 'await trySend(items);') },
  'Approve and refuse': { did: APPROVE, open: run('bun test src/staff', 'Run the tests', '') },
  'Email text and layout': {
    did: ['I look at the mail setup of the shop first.'],
    open: read('src/mail/setup.ts'),
  },
};

const TESTS = run('bun test', 'Run the tests', '48 pass, 0 fail');
const usual = (t: EngineTask): (Step | string)[] => [
  ...t.files.map(read),
  'I have what I need, and write the test first.',
  ...t.files.map((f) => edit(f, 'export {};', 'export const ready = true;')),
  TESTS,
];
const nameOf = (t: EngineTask) => t.text.replace(/ \([A-Z\d, ]+\)$/, '');

// What it did before the last thing it says. A step of the end changes nothing.
const didOf = (t: EngineTask) =>
  t.kind
    ? ['I read the plan, the notes of every task and the whole change.', TESTS]
    : (LIVE[nameOf(t)]?.did ?? usual(t));

type Said = { at: number; text: string };

// The events of one try, each with an id that stays while more come.
class Pages {
  readonly events: ChatEvent[] = [];
  constructor(private session: string) {}

  private id = (kind: string) => `${this.session}-${kind}${this.events.length}`;
  user({ at, text }: Said) {
    this.events.push({ id: this.id('u'), kind: 'user', text, at });
  }
  say(text: string, at: number) {
    this.events.push({ id: this.id('a'), kind: 'assistant', text, streaming: false, at });
  }
  did(what: Step | string, at: number) {
    if (typeof what === 'string') this.say(what, at);
    else this.step(what, at);
  }
  // Without `done` the step still runs.
  step([name, input, text]: Step, at: number, done = true) {
    const toolUseId = this.id('t');
    this.events.push({ id: toolUseId, kind: 'tool_use', name, input, summary: '', at });
    if (done) this.events.push({ id: this.id('r'), kind: 'tool_result', toolUseId, text, isError: false, at });
  }
}

// What its agent said last: the result, or the question it waits with.
const lastWords = (t: EngineTask) => t.summary ?? t.needs?.text ?? t.out?.checked;

function eventsOf(b: EngineBuild, t: EngineTask, at: EngineTask['tries'][number], said: Said[]) {
  const last = at === t.tries.at(-1);
  // A blocked task has asked and waits, so no step of it is open.
  const works = last && !at.end && t.step === 'build';
  const end = at.end ?? Date.now();
  const steps = last ? didOf(t) : didOf(t).slice(0, 2);
  const gap = (end - at.start) / (steps.length + 2);
  const pages = new Pages(at.session ?? `${b.id}-${t.n}-${at.n}`);
  const brief = t.kind ? `${t.text} of the build in ${b.spec}.` : `Do task ${t.n} of ${b.spec}: ${t.text}`;
  pages.user({ at: at.start, text: brief });
  for (const [i, step] of steps.entries()) pages.did(step, Math.round(at.start + gap * (i + 1)));
  for (const s of said.filter((x) => x.at >= at.start && x.at <= end)) pages.user(s);
  const words = last && lastWords(t);
  if (works) pages.step(LIVE[nameOf(t)]?.open ?? TESTS, pages.events.at(-1)?.at ?? at.start, false);
  else if (words) pages.say(words, end);
  return pages.events;
}

export function transcript(
  b: EngineBuild,
  // Your messages to its agent, in the order they were sent.
  said: Said[],
  o: { task: number; try?: number; before?: string; limit?: number },
): BuildTranscript {
  const t = everyTask(b.build).find((x) => x.n === o.task);
  const at = o.try === undefined ? t?.tries.at(-1) : t?.tries.find((x) => x.n === o.try);
  if (!t || !at) throw new Error('Nothing has run for this task yet');
  return pageBefore(eventsOf(b, t, at, said), o.before ?? '', o.limit);
}
