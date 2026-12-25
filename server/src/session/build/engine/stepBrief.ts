import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { hhmm, notesPath } from '../../../../../shared/build/build.js';
import { APP_VIEW, DIFFERENCE_RULE, designDir, versionFile } from '../../../../../shared/build/design.js';
import { REVIEW_RULE } from '../fixes.js';
import { onDisk } from '../../../workspace/mekk.js';
import { specFile } from './brief.js';
import { factsOf, leftTasks } from './result.js';
import { featuresOf, stepsOf } from './features.js';
import type { EngineBuild } from './runner.js';
import { shotsDir } from './screens.js';
import { baseOf } from './lane/trees.js';
import type { EngineTask } from './types.js';

// What the agents of the steps after the tasks are told. Each starts fresh, built nothing itself and changes nothing.

const HANDS_OFF = 'Change no code, no design, no spec and no notes.';
const WHOLE =
  'Test the finished feature in the real apps. Use every action on these screens, in every state, also what goes wrong and what has to be kept after the app or the server restarts. Try what the notes say was not checked.';
const AGAIN =
  'The feature was tested before and then fixed. In the real apps, test only what was fixed and what the fixes can have broken.';
const last = (tool: string) =>
  ` Take as many turns as you need. Only ${tool} finishes this, and only you call it, never a helper. Nobody answers questions here.`;

function checkText(b: EngineBuild) {
  const { result, command } = factsOf(b).check;
  if (result === 'none') return 'No check command ran.';
  const app = result === 'passed' ? ' If it built the app, use that one and compile nothing again.' : '';
  return `The check command \`${command}\` ${result} on this commit in ${b.cwd}, so do not run it again.${app}`;
}

// The code of a feature. The first review reads all of it, a later one only what came after.
function codePart(b: EngineBuild, t: EngineTask) {
  const before = stepsOf(b.build, t.feature, 'review').filter((s) => s !== t);
  const old = new Set(before.flatMap((s) => s.seen ?? []));
  const tasks = b.build.tasks.filter((x) => t.seen?.includes(x.n) && !old.has(x.n) && x.commits.length);
  if (!b.build.final || !tasks.length) return ['Look only at the screens below.'];
  const base = !before.length && b.build.features.length === 1 && baseOf(b);
  const spec = specFile(b);
  const drawn = b.build.screens?.length ? ' A page, dialog or panel that the spec does not name is a problem too.' : '';
  const sent = before.at(-1)?.out?.findings?.filter((f) => f.task) ?? [];
  return [
    `Read ${base ? `the whole change, \`git diff ${base}..HEAD\`` : 'the commits listed here'}, against ${spec} and ${notesPath(spec)}. ${REVIEW_RULE}${drawn} Name a missing test only for a bug the user reported, or for a rule that could break without anyone noticing.`,
    'The commits:',
    ...tasks.map((x) => `- Task ${x.n}, ${x.text}: ${x.commits.join(', ')}`),
    ...(sent.length
      ? ['The last review sent these back. Hand in again only what is still wrong:', ...sent.map((f) => `- ${f.text}`)]
      : []),
  ];
}

// Mekk's own script for its two apps. Another project has none and gets no line.
function appTools(b: EngineBuild, again: boolean) {
  if (!existsSync(path.join(b.cwd, 'scripts/apps.ts'))) return [];
  const saved = again
    ? 'Run the steps an earlier review saved in .retest again with `bun scripts/apps.ts retest <name>`.'
    : 'Save the steps you test with `drive --save <name>`, so that a later review can run them again.';
  return [`Open and use the apps with \`bun scripts/apps.ts launch|drive|inspect|compare\`. ${saved}`];
}

async function screenPart(b: EngineBuild, t: EngineTask) {
  const screens = b.build.screens?.filter((s) => t.due?.includes(s.id)) ?? [];
  if (!screens.length) return [];
  const dir = shotsDir(b, t.n);
  await mkdir(dir, { recursive: true });
  const design = onDisk(path.join(b.home, designDir(b.design ?? '')));
  const again = stepsOf(b.build, t.feature, 'review').some((s) => s !== t && s.out && !s.out.problem);
  return [
    '',
    again ? AGAIN : WHOLE,
    ...appTools(b, again),
    'Start what it needs once, such as the app, the test server and the emulator, take all pictures in that one run, and stop what you started. Compare each of these screens with its approved design. Trust only what you see.',
    ...screens.map(
      (s) =>
        `- ${s.name} (id ${s.id}, ${APP_VIEW[s.app]}): ${s.version ? path.join(design, versionFile(s.id, s.version)) : 'no design'}, states ${s.states.join(', ')}`,
    ),
    ...(screens.some((s) => !s.version)
      ? ['A screen with "no design" only gets its pictures: compare it with nothing and give it no differences.']
      : []),
    `Take a picture of the real, built screen for every state above, in light and in dark, in the way this project's AGENTS.md says pictures are taken. Never use a picture of the drawing. Do not end your turn while a command still takes pictures. Save each as a PNG in ${dir}.`,
    `${DIFFERENCE_RULE} What the spec asks for, or the notes say was left that way on purpose, is no difference. What does not work when you use it is a finding. If a picture cannot be taken, say why in "problem" and go on with the others.`,
  ];
}

async function reviewBrief(b: EngineBuild, t: EngineTask) {
  const feature = featuresOf(b).find((f) => f.id === t.feature);
  const what = feature?.name ? `the feature "${feature.name}"` : 'a build';
  return [
    `Every task of ${what} is merged. Review it as a whole.${feature?.text ? ` What it does: ${feature.text}` : ''} You built none of it. ${HANDS_OFF} ${checkText(b)}`,
    ...codePart(b, t),
    ...(await screenPart(b, t)),
    '',
    `Then call review_done.${last('review_done')}`,
  ].join('\n');
}

function recapBrief(b: EngineBuild) {
  const spec = specFile(b);
  const { tasks } = b.build;
  const { findings, unchecked } = factsOf(b);
  const left = leftTasks(b);
  const parts = featuresOf(b)
    .filter((p) => !p.found?.plan)
    .map((p) => {
      const own = tasks.filter((t) => p.tasks.includes(t.n));
      const works = own.flatMap((t) => (t.step === 'done' && t.works ? [t.works] : []));
      const open = own.filter((t) => left.some((l) => l.task === t.n)).map((t) => t.n);
      return `- ${p.id}${p.name ? `, ${p.name}` : ''}: ${own.length - open.length} of ${own.length} tasks done${open.length ? `, not done: ${open.join(', ')}` : ''}. ${works.join(' ')}`;
    });
  const list = (title: string, lines: string[]) => [
    `${title}:`,
    ...(lines.length ? lines : ['None']).map((l) => `- ${l.replace(/^- /, '')}`),
  ];
  return [
    `A build is over. Tell the user what they have now. Read ${specFile(b)} and ${notesPath(spec)} first. ${HANDS_OFF} Then call recap_done.${last('recap_done')}`,
    '',
    ...list('Parts, each with its id', parts),
    ...list(
      'Tasks that are not done',
      left.map((l) => `Task ${l.task}, ${l.title}: ${l.detail}`),
    ),
    `Check: ${checkText(b)}`,
    ...list('Not checked, as far as is known. Add what the notes say was not tried', unchecked),
    ...list(
      'Problems nobody fixed. The user sees this list, so do not repeat it',
      findings.map((f) => f.text),
    ),
  ].join('\n');
}

// A search for more work. It finds one thing: the build makes a small one, and a new one is only a plan.
function lookBrief(b: EngineBuild) {
  const { until, more, screens = [], features } = b.build;
  const { findings } = factsOf(b);
  const found = features.filter((f) => f.found).map((f) => f.name);
  const tried = b.build.steps?.flatMap((t) => (t.kind === 'look' && t.out?.tried) || []) ?? [];
  const list = (title: string, lines: string[]) => (lines.length ? [title, ...lines.map((l) => `- ${l}`)] : []);
  return [
    `The features the user asked for in a build are built or wait for the user${until ? `, and there is time until ${hhmm(until)}` : ''}. Find one more thing that is worth doing. The user said what to look for:`,
    more ?? '',
    '',
    `Read ${specFile(b)} and ${notesPath(specFile(b))} for what the build is about. ${checkText(b)} Open the built app and try it as the user would. Then look at the problems below, and with data_find at the open tasks on the Board for this project. You work in ${b.cwd}. Change no code, and no spec, notes or drawing that is there already.`,
    ...list(
      'Problems the reviews found and nobody fixed:',
      findings.map((f) => f.text),
    ),
    ...list('Found before in this build, so leave these out:', found),
    ...list('Earlier searches looked here, so look somewhere else:', tried),
    ...list(
      'The screens of this build:',
      screens.map((s) => s.name),
    ),
    '',
    'Pick only the most useful thing, and be sure it is real: see it go wrong or missing yourself.',
    '- A bug or a small change, such as a label, an icon or one more row: hand it in as small. The build makes it.',
    `- A new feature, or a layout with parts moved, added or removed: never as small. Draw it and write its plan with write_plan, without asking anyone and with no question left open, and hand in its slug as planned. The build makes it now, and the user looks at it later. The project folder of the plan is ${b.home}: its drawings go in there.`,
    '- Nothing worthwhile: hand in neither. That is a good answer too.',
    '',
    `Then call look_done.${last('look_done')}`,
  ].join('\n');
}

export async function stepBrief(b: EngineBuild, n: number) {
  const t = b.build.steps?.find((s) => s.n === n);
  if (t?.kind === 'review') return reviewBrief(b, t);
  if (t?.kind === 'recap') return recapBrief(b);
  if (t?.kind === 'look') return lookBrief(b);
  throw new Error(`the build has no step ${n} with an agent`);
}
