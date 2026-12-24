import { describe, expect, it } from 'bun:test';
import { buildFlow } from '../flow.js';
import { finalCheck, specDesign, specScreens, specTasks } from '../specTasks.js';
import { taskList, taskPart } from '../taskPart.js';
import { buildOrder, decisionsOf, MAX_NAME, parsePlan, patchPlan } from './plan.js';
import { planSpec, unticked } from './spec.js';
import { olderRefunds, refunds, smallTask } from './testPlan.js';

const parse = (input: object) => parsePlan(JSON.stringify(input));
function good(input: object) {
  const got = parse(input);
  if ('problem' in got) throw new Error(got.problem);
  return got.plan;
}
function specOf(input: object, drawn: Record<string, number> = {}) {
  const got = planSpec(good(input), drawn);
  if ('problem' in got) throw new Error(got.problem);
  return got.text;
}
const DRAWN = { order: 1, form: 1, list: 2 };
type Refunds = ReturnType<typeof refunds>;
function changed(edit: (p: Refunds) => void) {
  const p = refunds();
  edit(p);
  return p;
}

describe('reading a plan', () => {
  it('reads the plan of the drawings and orders its tasks', () => {
    const plan = good(refunds());
    expect(plan.parts.map((p) => p.tasks.length)).toEqual([3, 3, 4, 2]);
    expect(buildOrder(plan).map((t) => t.id)).toEqual([
      'show',
      'age',
      'open',
      'items',
      'reason',
      'errors',
      'money',
      'page',
      'approve',
      'notes',
      'text',
      'send',
    ]);
    // plan.json is read by the same function.
    expect(good(plan)).toEqual(plan);
  });

  const cases: [string, string, (p: Refunds) => void][] = [
    ['a missing line', 'parts[1].notice is missing', (p) => void Object.assign(p.parts[1], { notice: ' ' })],
    [
      'seven parts',
      '7 parts are too many',
      (p) => {
        for (const n of [1, 2, 3])
          p.parts.push({ ...p.parts[3], id: `e${n}`, tasks: [{ ...p.parts[3].tasks[0], id: `t${n}` }] });
      },
    ],
    ['a part without a task', 'parts[0] has no task', (p) => void Object.assign(p.parts[0], { tasks: [] })],
    [
      'a feature name over one row',
      `parts[0].name has 45 characters, over ${MAX_NAME}`,
      (p) => void Object.assign(p.parts[0], { name: 'x'.repeat(45) }),
    ],
    [
      'a task name over one row',
      `parts[1].tasks[2].name has 45 characters, over ${MAX_NAME}`,
      (p) => void Object.assign(p.parts[1].tasks[2], { name: 'x'.repeat(45) }),
    ],
    [
      'a decision without a reason',
      'decisions[1].why is missing',
      (p) => void Object.assign(p.decisions[1], { why: '' }),
    ],
    [
      'a task behind one that does not exist',
      'task "send" names "mony"',
      (p) => void Object.assign(p.parts[3].tasks[1], { after: ['mony'] }),
    ],
    [
      'tasks that wait for each other',
      'wait for each other',
      (p) => void Object.assign(p.parts[2].tasks[1], { after: ['notes'] }),
    ],
    [
      'a screen no task changes',
      'no task changes the screen "form"',
      (p) => void Object.assign(p.parts[1].tasks[0], { screens: [] }),
    ],
    [
      'two tasks with one id',
      'two tasks have the id "show"',
      (p) => void Object.assign(p.parts[0].tasks[1], { id: 'show' }),
    ],
    ['a skipped check', 'check can be "skip" only', (p) => void Object.assign(p, { check: 'skip' })],
    ['a check on two lines', 'check is not one command', (p) => void Object.assign(p, { check: 'bun test\nrm x' })],
    ['nothing on what stays', 'untouched is not a list', (p) => void Object.assign(p, { untouched: undefined })],
    ['a story of one step', 'story needs 2 to 5 steps', (p) => void p.story.splice(1)],
  ];
  for (const [name, problem, edit] of cases)
    it(`refuses ${name} and says where`, () => {
      const got = parse(changed(edit));
      expect('problem' in got && got.problem).toContain(problem);
    });
});

describe('the decisions of a plan', () => {
  it('keeps one that had no options, with its reason', () => {
    const plan = good(refunds());
    expect(decisionsOf(plan)[0]).toEqual({
      id: 'age',
      what: 'They can ask for 30 days.',
      why: 'Your terms page says 30 days',
    });
    expect(plan.choices).toEqual([]);
    expect(specOf(refunds())).toContain('- They can ask for 30 days. Why: Your terms page says 30 days.');
  });

  it('reads an older plan, whose choices are its decisions', () => {
    const plan = good(olderRefunds());
    expect(plan.choices.map((c) => c.pick)).toEqual(['30 days', 'Staff, always']);
    expect(decisionsOf(plan)[1]).toEqual({
      id: 'who',
      what: 'Who approves? Staff, always',
      why: 'A wrong refund cannot be taken back',
    });
    expect(good(plan)).toEqual(plan);
    expect(specOf(olderRefunds())).toContain('How late can they ask? **30 days**');
    const wrong = olderRefunds();
    wrong.choices[0].pick = '60 days';
    expect(parse(wrong)).toEqual({
      problem: expect.stringContaining('choices[0].pick "60 days" is not one of its options: 30 days, 14 days'),
    });
  });
});

describe('the spec of a plan', () => {
  it('reads back with the parsers of a spec', () => {
    const text = specOf(refunds(), DRAWN);
    expect(specTasks(text).map((t) => t.text)[0]).toBe('Show the button');
    expect(finalCheck(text)).toEqual({ command: 'bun run check' });
    expect(specDesign(text)).toBe('refunds');
    expect(specScreens(text)).toEqual([
      { name: 'Order page', version: 1 },
      { name: 'Refund form', version: 1 },
      { name: 'Refund list', version: 2 },
    ]);
    expect(taskList(text)[0]).toEqual({
      n: 1,
      text: 'Show the button',
      open: true,
      files: ['src/show.ts'],
      after: [],
      screens: ['Order page'],
    });
    expect(taskList(text)[11].after).toEqual([7, 11]);
    expect(buildFlow(text, { state: 'running', why: '' }, []).total).toBe(12);
    expect(text).toContain('  After: task 7\n');
  });

  it('gives a task the rules, and of the details only the requirements it covers', () => {
    const input = changed((p) => {
      p.details = '- R1 Money is in cents.\n- R2 The list is sorted.';
      Object.assign(p.parts[2].tasks[1], { refs: ['R1'] });
    });
    const text = specOf(input, DRAWN);
    const part = taskPart({ path: 's', text }, { path: 'n', text: '' }, [], 7);
    expect(part).toContain('They can ask for 30 days.');
    expect(part).toContain('Do not touch: Checkout');
    expect(part).toContain('Money is in cents');
    expect(part).not.toContain('The list is sorted');
  });

  const wrong: [string, string, (p: Refunds) => void][] = [
    [
      'a checkbox in details',
      'it reads as 13 tasks instead of 12',
      (p) => void Object.assign(p, { details: `${p.details}\n- [ ] More` }),
    ],
    [
      'an open code block in a task',
      'instead of 12',
      (p) => void Object.assign(p.parts[2].tasks[1], { what: 'So:\n```\nx' }),
    ],
    [
      'a requirement details does not have',
      'covers R7',
      (p) => void Object.assign(p.parts[0].tasks[0], { refs: ['R7'] }),
    ],
  ];
  for (const [name, problem, edit] of wrong)
    it(`refuses ${name}`, () => {
      const got = planSpec(good(changed(edit)), DRAWN);
      expect('problem' in got && got.problem).toContain(problem);
    });

  it('has no Design line for a plan without screens', () => {
    const text = specOf(
      changed((p) => {
        for (const part of p.parts) {
          Object.assign(part, { screens: undefined });
          for (const t of part.tasks) Object.assign(t, { screens: undefined });
        }
      }),
    );
    expect(specDesign(text)).toBeNull();
    expect(specScreens(text)).toEqual([]);
    expect(specTasks(text)).toHaveLength(12);
  });

  it('takes one small task with no check', () => {
    const text = specOf(smallTask());
    expect(finalCheck(text)).toEqual({ skip: true });
    expect(specScreens(text)).toEqual([{ name: 'Order page', small: true }]);
    expect(specTasks(text)).toHaveLength(1);
  });

  it('is the same while a build ticks its tasks', () => {
    const text = specOf(refunds(), DRAWN);
    const running = text
      .replace('- [ ] Send', '- [x] Send')
      .replace('- [ ] Show the button', '- [ ] Show the button (in progress: build)');
    expect(unticked(running)).toBe(text);
  });
});

it('changes only the sent parts and decisions of a plan', () => {
  const old = good(refunds());
  const email = { ...refunds().parts[3], notice: 'With the shop logo.' };
  const next = good(patchPlan(old, { parts: [email], remove: ['who'], check: undefined }));
  expect(next.parts.slice(0, 3)).toEqual(old.parts.slice(0, 3));
  expect(next.parts[3].notice).toBe('With the shop logo.');
  expect(next.decisions?.map((d) => d.id)).toEqual(['age']);
  expect(next.check).toBe('bun run check');
});
