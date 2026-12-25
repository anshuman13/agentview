import { designDir, screenRef } from '../design.js';
import { finalCheck, specDesign, specScreens, specTasks, taskScreens } from '../specTasks.js';
import { taskPart } from '../taskPart.js';
import { buildOrder, planScreens, SKIP_CHECK, type Plan, type PlanTask } from './plan.js';

// The spec the task agents read, made from the plan, so a change to a part or a decision always reaches it.

export const planSpecPath = (slug: string) => `.mekk/specs/${slug}.md`;

// The version of each drawn screen, by its id.
export type Drawn = Record<string, number>;

const taskText = (t: PlanTask) => (t.refs.length ? `${t.name} (${t.refs.join(', ')})` : t.name);

// Indented under the task. A blank line would end it.
const under = (text: string) =>
  text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => `  ${l.trimEnd()}`);

function screensLine(plan: Plan, t: PlanTask, drawn: Drawn) {
  const refs = planScreens(plan)
    .filter((s) => t.screens.includes(s.id))
    .map((screen) =>
      drawn[screen.id] ? screenRef({ screen, version: drawn[screen.id] }) : `${screen.name} (${screen.change})`,
    );
  return refs.join(', ') || 'none';
}

// from: how many tasks stand before the plan's own in the spec.
function taskBlock(plan: Plan, t: PlanTask, order: PlanTask[], drawn: Drawn, from = 0) {
  const after = order.flatMap((o, i) => (t.after.includes(o.id) ? [`task ${from + i + 1}`] : []));
  return [
    ...(t.files.length ? [`  Files: ${t.files.map((f) => `\`${f}\``).join(', ')}`] : []),
    `  Screens: ${screensLine(plan, t, drawn)}`,
    ...(after.length ? [`  After: ${after.join(', ')}`] : []),
    ...under(`What: ${t.what}`),
    ...(t.subtasks ? ['  Subtasks:', ...t.subtasks.map((s, i) => `  ${i + 1}. **${s.name}** ${s.what}`)] : []),
    `  Done when: ${t.done}`,
  ];
}

// The tasks of each part for the end of another spec, after `from` tasks. file: this plan's own spec, which keeps the rules
// and the requirements, since both plans can have an R1.
export function joinedTasks(plan: Plan, drawn: Drawn, from: number, file: string) {
  const order = plan.parts.flatMap((p) => buildOrder(plan).filter((t) => p.tasks.includes(t)));
  return plan.parts.map((p) =>
    order
      .filter((t) => p.tasks.includes(t))
      .map((t) =>
        [
          t.name,
          `  Spec: \`${file}\` has the rules and the design of this task${t.refs.length ? `, which covers ${t.refs.join(', ')} there` : ''}. Read it first. It goes before what the rest of this spec says.`,
          ...taskBlock(plan, t, order, drawn, from),
        ].join('\n'),
      ),
  );
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

// The headings with "Rules" and "checks" are the ones taskPart gives to every task.
function render(plan: Plan, drawn: Drawn) {
  const order = buildOrder(plan);
  const place = (t: PlanTask) => order.findIndex((o) => o.id === t.id) + 1;
  return `${[
    `# ${plan.title}`,
    `Goal: ${plan.goal}`,
    `Final check: ${plan.check ? `\`${plan.check}\`` : SKIP_CHECK}`,
    ...(Object.keys(drawn).length ? [`Design: ${designDir(plan.slug)}`] : []),
    ...(plan.story.length ? ['', '## How it goes'] : []),
    ...plan.story.map((s, i) => `${i + 1}. ${s.title}${s.detail ? `: ${s.detail}` : ''}`),
    '',
    '## Rules from the plan',
    ...(plan.decisions ?? []).map((d) => `- ${sentence(d.what)} Why: ${sentence(d.why)}`),
    ...plan.choices.map(
      (c) =>
        `- ${c.question} **${c.pick}**. Why: ${c.why.replace(/[.\s]+$/, '')}. Not picked: ${c.options.filter((o) => o !== c.pick).join(', ')}.`,
    ),
    ...plan.untouched.map((u) => `- Do not touch: ${u}`),
    ...(plan.note ? [`- ${plan.note}`] : []),
    '- Build only what the plan names.',
    '',
    '## Parts and their checks',
    ...plan.parts.flatMap((p) => [
      `### ${p.name}`,
      p.notice,
      '',
      `Tasks: ${p.tasks.map(place).join(', ')}`,
      '',
      `Proved by: ${p.proof}`,
      '',
    ]),
    '## Requirements and design',
    plan.details,
    '',
    '## Tasks',
    ...order.flatMap((t) => [`- [ ] ${taskText(t)}`, ...taskBlock(plan, t, order, drawn)]),
  ].join('\n')}\n`;
}

const HINT = 'Look for a checkbox line, an open code block or a "Screens:" line in details or in the "what" of a task';

// What the readers of a spec would take from this one that the plan does not say, null when they agree.
function misread(text: string, plan: Plan, drawn: Drawn) {
  const order = buildOrder(plan);
  const tasks = specTasks(text);
  if (tasks.length !== order.length) return `it reads as ${tasks.length} tasks instead of ${order.length}. ${HINT}`;
  const wrong = order.find((t, i) => tasks[i].text !== taskText(t) || tasks[i].done);
  if (wrong) return `the task "${wrong.name}" cannot be read back. Change its name`;
  const screens = order.flatMap((t) => taskScreens([`Screens: ${screensLine(plan, t, drawn)}`]));
  const names = order.flatMap((t) => planScreens(plan).filter((s) => t.screens.includes(s.id)));
  if (screens.length !== names.length || screens.some((s, i) => s.name !== names[i].name))
    return 'the name of a screen cannot be read back. Use plain words for it';
  if (JSON.stringify(specScreens(text)) !== JSON.stringify(screens))
    return `the screens of its tasks cannot be read back. ${HINT}`;
  if ((finalCheck(text).command ?? null) !== plan.check) return 'its check command cannot be read back';
  if (specDesign(text) !== (Object.keys(drawn).length ? plan.slug : null))
    return 'its Design line cannot be read back. Leave a "Design:" line out of details';
  const empty = { path: '', text: '' };
  for (let n = 1; n <= order.length; n++) {
    const missing = /^Not found by name: (.+?)\. Search/m.exec(taskPart({ path: '', text }, empty, [], n))?.[1];
    if (missing)
      return `task "${order[n - 1].id}" covers ${missing}, which details does not have as the start of a line`;
  }
  return null;
}

export function planSpec(plan: Plan, drawn: Drawn): { text: string } | { problem: string } {
  const text = render(plan, drawn);
  const problem = misread(text, plan, drawn);
  return problem ? { problem: `the spec of this plan is wrong: ${problem}` } : { text };
}

// The spec of a plan another build took over: its tasks are ticked there, so here they are a plain list.
export const withoutBoxes = (text: string) => text.replace(/^- \[ \] /gm, '- ');

// The spec without what a running build writes in its boxes.
export const unticked = (text: string) =>
  text.replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[[xX~]\]/gm, '$1[ ]').replace(/ \(in progress(?::[^)]*)?\)$/gm, '');
