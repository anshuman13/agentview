import { oneLine, readScreen, type DesignScreen } from '../design.js';
import { Broken, fields, items, kebab, read, unique, words, type Fields } from '../fields.js';
import { taskRefs } from '../taskPart.js';

// The plan of a build: what you approve with Build all. The chat's agent writes it with write_plan, the spec is made
// from it (spec.ts), and both apps show it.

export type PlanStep = { title: string; detail?: string };
// now: the path of a picture or an HTML drawing of the screen as it is today.
export type PlanScreen = DesignScreen & { now?: string };
export type PlanSubtask = { name: string; what: string };
export type PlanTask = {
  id: string;
  name: string;
  // For the agent that builds it.
  what: string;
  // The pieces of it, in the order its one agent builds them.
  subtasks?: PlanSubtask[];
  files: string[];
  // Ids of screens of the plan.
  screens: string[];
  // Ids of tasks that come before it.
  after: string[];
  // Built first in its part, because it is the riskiest.
  first?: boolean;
  // Requirements in `details` it covers, such as R1. Without any the task gets all of `details`.
  refs: string[];
  done: string;
  // Commands it will run that need your permission, each exactly as it runs them.
  commands?: { command: string; why: string }[];
  // What only you can decide and have not yet.
  questions?: { question: string; answers: { answer: string; result: string }[] }[];
};
export type PlanPart = {
  id: string;
  name: string;
  // One line on what you will notice.
  notice: string;
  screens: PlanScreen[];
  tasks: PlanTask[];
  proof: string;
};
// What the agent decided by itself, each in one sentence.
export type PlanDecision = { id: string; what: string; why: string };
// How older plans keep a decision. A new one has none.
export type PlanChoice = {
  id: string;
  question: string;
  options: string[];
  pick: string;
  why: string;
  // Ids of the screens whose drawing shows the pick.
  shows: string[];
};
export type Plan = {
  slug: string;
  title: string;
  goal: string;
  story: PlanStep[];
  parts: PlanPart[];
  // None in an older plan.
  decisions?: PlanDecision[];
  choices: PlanChoice[];
  untouched: string[];
  note?: string;
  // The command that checks each merge. Null only for a plan of one small task.
  check: string | null;
  // The requirements and the technical design, for the agents.
  details: string;
};

const MAX_OPTIONS = 4;
// The name of a feature or a task fits one row on the phone.
export const MAX_NAME = 44;
export const SKIP_CHECK = 'skip';

function line(value: unknown, where: string, max: number) {
  const text = oneLine(words(value, where));
  if (text.length > max) throw new Broken(`${where} has ${text.length} characters, over ${max}: say it shorter`);
  return text;
}

const optional = <T>(value: unknown, parse: (v: unknown) => T) =>
  value === undefined || value === null || value === '' ? undefined : parse(value);

const listOf = <T>(value: unknown, where: string, parse: (v: unknown, at: string) => T) =>
  items(value ?? [], where).map((v, i) => parse(v, `${where}[${i}]`));

function step(value: unknown, at: string): PlanStep {
  const s = fields(value, at);
  const detail = optional(s.detail, (v) => line(v, `${at}.detail`, 80));
  return { title: line(s.title, `${at}.title`, 60), ...(detail && { detail }) };
}

function planScreen(value: unknown, at: string): PlanScreen {
  const screen = readScreen(value, at);
  const now = optional(fields(value, at).now, (v) => words(v, `${at}.now`));
  return { ...screen, ...(now && { now }) };
}

function file(value: unknown, at: string) {
  const path = words(value, at);
  if (/[`\r\n]/.test(path)) throw new Broken(`${at} is not one path`);
  return path;
}

function ref(value: unknown, at: string) {
  const id = words(value, at);
  if (!/^[A-Z]{1,2}\d+$/.test(id)) throw new Broken(`${at} "${id}" is not a requirement id such as R1`);
  return id;
}

function command(value: unknown, at: string) {
  const c = fields(value, at);
  const text = words(c.command, `${at}.command`).trim();
  if (/[\r\n]/.test(text)) throw new Broken(`${at}.command is not one command on one line`);
  return { command: text, why: line(c.why, `${at}.why`, 200) };
}

function question(value: unknown, at: string) {
  const q = fields(value, at);
  const answers = listOf(q.answers, `${at}.answers`, (v, where) => {
    const a = fields(v, where);
    return { answer: line(a.answer, `${where}.answer`, 80), result: line(a.result, `${where}.result`, 200) };
  });
  if (answers.length < 2 || answers.length > MAX_OPTIONS) throw new Broken(`${at} needs 2 to ${MAX_OPTIONS} answers`);
  unique(
    answers.map((a) => a.answer),
    `answers of ${at} are`,
  );
  return { question: line(q.question, `${at}.question`, 200), answers };
}

function subtask(value: unknown, at: string): PlanSubtask {
  const s = fields(value, at);
  const name = line(s.name, `${at}.name`, MAX_NAME);
  if (name.includes('*')) throw new Broken(`${at}.name has a *: use plain words`);
  return { name, what: oneLine(words(s.what, `${at}.what`)) };
}

function task(value: unknown, at: string): PlanTask {
  const t = fields(value, at);
  const name = line(t.name, `${at}.name`, MAX_NAME);
  if (taskRefs(name).length) throw new Broken(`${at}.name has requirement ids in brackets: put them in refs`);
  const commands = listOf(t.commands, `${at}.commands`, command);
  const subtasks = listOf(t.subtasks, `${at}.subtasks`, subtask);
  const questions = listOf(t.questions, `${at}.questions`, question);
  if (t.first !== undefined && typeof t.first !== 'boolean') throw new Broken(`${at}.first is not true or false`);
  return {
    id: kebab(t.id, `${at}.id`),
    name,
    what: words(t.what, `${at}.what`),
    ...(subtasks.length && { subtasks }),
    files: listOf(t.files, `${at}.files`, file),
    screens: listOf(t.screens, `${at}.screens`, words),
    after: listOf(t.after, `${at}.after`, words),
    ...(t.first && { first: true }),
    refs: listOf(t.refs, `${at}.refs`, ref),
    done: oneLine(words(t.done, `${at}.done`)),
    ...(commands.length && { commands }),
    ...(questions.length && { questions }),
  };
}

function part(value: unknown, at: string): PlanPart {
  const p = fields(value, at);
  const tasks = listOf(p.tasks, `${at}.tasks`, task);
  if (!tasks.length) throw new Broken(`${at} has no task`);
  return {
    id: kebab(p.id, `${at}.id`),
    name: line(p.name, `${at}.name`, MAX_NAME),
    notice: line(p.notice, `${at}.notice`, 160),
    screens: listOf(p.screens, `${at}.screens`, planScreen),
    tasks,
    proof: line(p.proof, `${at}.proof`, 300),
  };
}

function decision(value: unknown, at: string): PlanDecision {
  const d = fields(value, at);
  return { id: kebab(d.id, `${at}.id`), what: line(d.what, `${at}.what`, 200), why: line(d.why, `${at}.why`, 200) };
}

function choice(value: unknown, at: string): PlanChoice {
  const c = fields(value, at);
  const options = listOf(c.options, `${at}.options`, (v, where) => line(v, where, 80));
  if (options.length < 2 || options.length > MAX_OPTIONS) throw new Broken(`${at} needs 2 to ${MAX_OPTIONS} options`);
  unique(options, `options of ${at} are`);
  const pick = line(c.pick, `${at}.pick`, 80);
  if (!options.includes(pick))
    throw new Broken(`${at}.pick "${pick}" is not one of its options: ${options.join(', ')}`);
  return {
    id: kebab(c.id, `${at}.id`),
    question: line(c.question, `${at}.question`, 120),
    options,
    pick,
    why: line(c.why, `${at}.why`, 200),
    shows: listOf(c.shows, `${at}.shows`, words),
  };
}

function checkCommand(value: unknown) {
  const command = words(value, 'check');
  if (command.toLowerCase() === SKIP_CHECK) return null;
  if (/[`\r\n]/.test(command)) throw new Broken('check is not one command on one line without backticks');
  return command;
}

// Every decision of a plan, also those an older one keeps as choices.
export const decisionsOf = ({ decisions = [], choices }: Pick<Plan, 'decisions' | 'choices'>): PlanDecision[] => [
  ...decisions,
  ...choices.map((c) => ({ id: c.id, what: `${c.question} ${c.pick}`, why: c.why })),
];

// What a build looks for when all is built before its stop time. You see it before you start and can change it.
export function morePrompt(plan?: Pick<Plan, 'parts' | 'untouched'> | null) {
  const names = plan?.parts.map((p) => p.name).join(', ');
  const { untouched = [] } = plan ?? {};
  return [
    names ? `Try this the way I would: ${names}.` : 'Try what this build made the way I would.',
    'Look for bugs, rough edges and missing pieces.',
    ...(untouched.length ? [`Leave this as it is: ${untouched.join(', ')}.`] : []),
  ].join(' ');
}

export const planScreens = (plan: Pick<Plan, 'parts'>) => plan.parts.flatMap((p) => p.screens);
export const planTasks = (plan: Pick<Plan, 'parts'>) => plan.parts.flatMap((p) => p.tasks);

// The tasks in the order of the spec: part by part, in each the ones to build first, and each behind those it comes after.
export function buildOrder(plan: Pick<Plan, 'parts'>): PlanTask[] {
  const all = planTasks(plan);
  const out: PlanTask[] = [];
  const visit = (t: PlanTask, path: PlanTask[]) => {
    if (out.includes(t)) return;
    if (path.includes(t)) throw new Broken(`the tasks ${[...path, t].map((x) => x.id).join(', ')} wait for each other`);
    for (const id of t.after) {
      const before = all.find((x) => x.id === id);
      if (before) visit(before, [...path, t]);
    }
    out.push(t);
  };
  for (const p of plan.parts) for (const t of [...p.tasks.filter((x) => x.first), ...p.tasks]) visit(t, []);
  return out;
}

function named(ids: string[], known: string[], where: string, what: string) {
  const wrong = ids.find((id) => !known.includes(id));
  if (wrong) throw new Broken(`${where} names "${wrong}", which is not the id of a ${what} of this plan`);
}

// What the parts say about each other.
function checkWhole(plan: Plan) {
  const screens = planScreens(plan);
  const tasks = planTasks(plan);
  const ids = screens.map((s) => s.id);
  unique(
    plan.parts.map((p) => p.id),
    'parts have the id',
  );
  unique(
    tasks.map((t) => t.id),
    'tasks have the id',
  );
  unique(ids, 'screens have the id');
  unique(
    screens.map((s) => s.name.toLowerCase()),
    'screens have the name',
  );
  unique(
    decisionsOf(plan).map((d) => d.id),
    'decisions have the id',
  );
  if (tasks.length > 1 && plan.story.length < 2) throw new Broken('story needs at least 2 steps');
  if (tasks.length > 1 && !plan.check)
    throw new Broken('check can be "skip" only for a plan of one small task: give the command');
  for (const t of tasks) {
    named(
      t.after,
      tasks.map((x) => x.id),
      `task "${t.id}"`,
      'task',
    );
    named(t.screens, ids, `task "${t.id}"`, 'screen');
  }
  for (const c of plan.choices) named(c.shows, ids, `choice "${c.id}"`, 'screen');
  const unbuilt = screens.find((s) => !tasks.some((t) => t.screens.includes(s.id)));
  if (unbuilt) throw new Broken(`no task changes the screen "${unbuilt.id}": name it in the screens of a task`);
  buildOrder(plan);
}

function plan(top: Fields): Plan {
  const note = optional(top.note, (v) => line(v, 'note', 400));
  const parts = listOf(top.parts, 'parts', part);
  const decisions = listOf(top.decisions, 'decisions', decision);
  if (!parts.length) throw new Broken('parts is empty');
  const whole: Plan = {
    slug: kebab(top.slug, 'slug'),
    title: line(top.title, 'title', 60),
    goal: line(top.goal, 'goal', 300),
    story: listOf(top.story, 'story', step),
    parts,
    ...(decisions.length > 0 && { decisions }),
    choices: listOf(top.choices, 'choices', choice),
    untouched: items(top.untouched, 'untouched').map((v, i) => line(v, `untouched[${i}]`, 80)),
    ...(note && { note }),
    check: top.check === null ? null : checkCommand(top.check),
    details: words(top.details, 'details'),
  };
  checkWhole(whole);
  return whole;
}

// A plan as the agent or plan.json gives it, or what is wrong with it.
export function parsePlan(text: string): { plan: Plan } | { problem: string } {
  const got = read(text, 'plan', plan);
  return 'value' in got ? { plan: got.value } : got;
}

const idOf = (value: unknown) =>
  typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string' ? value.id : null;

// A list with the sent items in place of those with the same id, new ones at the end.
function patched(old: { id: string }[], sent: unknown, removed: unknown[]) {
  if (sent !== undefined && !Array.isArray(sent)) return sent;
  const items: unknown[] = sent ?? [];
  const kept = old.map((o) => items.find((s) => idOf(s) === o.id) ?? o);
  const added = items.filter((s) => !old.some((o) => o.id === idOf(s)));
  return [...kept, ...added].filter((x) => !removed.includes(idOf(x)));
}

// A change to a plan: what the call leaves out stays, and parts, decisions and choices are replaced one by one.
export function patchPlan(old: Plan, input: Fields): Fields {
  const { remove, ...sent } = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  const gone = Array.isArray(remove) ? remove : [];
  return {
    ...old,
    ...sent,
    parts: patched(old.parts, sent.parts, gone),
    decisions: patched(old.decisions ?? [], sent.decisions, gone),
    choices: patched(old.choices, sent.choices, gone),
  };
}
