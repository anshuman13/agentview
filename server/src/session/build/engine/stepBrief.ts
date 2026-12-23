import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { notesPath } from '../../../../../shared/build/build.js';
import { APP_VIEW, DIFFERENCE_RULE, designDir, versionFile } from '../../../../../shared/build/design.js';
import { REVIEW_RULE } from '../../../../../shared/build/recap.js';
import { onDisk } from '../../../workspace/mekk.js';
import { specFile, TAKE_PICTURES } from './brief.js';
import { factsOf, leftTasks } from './result.js';
import { partsOf } from './parts.js';
import type { EngineBuild } from './runner.js';
import { shotsDir } from './screens.js';
import type { EngineTask } from './types.js';

// What the agents of the last steps are told. Each starts fresh, built nothing itself and changes nothing.

const HANDS_OFF = 'Change no code, no design, no spec and no notes.';
const last = (tool: string) =>
  ` Take as many turns as you need. Only ${tool} finishes this, and only you call it, never a helper. Nobody answers questions here.`;

function checkText(b: EngineBuild) {
  const { result, command } = factsOf(b).check;
  if (result === 'none') return 'No check command ran.';
  return `The check command \`${command}\` ${result} on this commit, so do not run it again.`;
}

// The first review reads everything since the build began, a later one only what came after.
function reviewBrief(b: EngineBuild, t: EngineTask) {
  const old = new Set(b.build.steps?.filter((s) => s.kind === 'review' && s !== t).flatMap((s) => s.seen ?? []));
  const tasks = b.build.tasks.filter((x) => t.seen?.includes(x.n) && !old.has(x.n) && x.commits.length);
  const first = b.build.tasks.filter((x) => x.tries.length).sort((x, y) => x.tries[0].start - y.tries[0].start)[0];
  const base = !old.size && first && b.bases[first.n];
  const commits = tasks.map((x) => `- Task ${x.n}, ${x.text}: ${x.commits.join(', ')}`).join('\n');
  const spec = specFile(b);
  const drawn = b.build.screens?.length ? ' A page, dialog or panel that the spec does not name is a problem too.' : '';
  return `Every task of a build is over. Review its ${base ? `whole change, \`git diff ${base}..HEAD\`` : 'newest commits, listed below'}, against ${spec} and ${notesPath(spec)}. You built none of it. ${HANDS_OFF} ${checkText(b)} ${REVIEW_RULE}${drawn} Then call review_done.${last('review_done')}\n\nThe commits:\n${commits}`;
}

async function compareBrief(b: EngineBuild, t: EngineTask) {
  const dir = shotsDir(b, t.n);
  await mkdir(dir, { recursive: true });
  const design = onDisk(path.join(b.home, designDir(b.design ?? '')));
  const screens = b.build.screens?.filter((s) => t.due?.includes(s.id)) ?? [];
  return [
    `The screens of a build are finished. Compare each one with its approved design. You did not build them, so trust only what you see. ${HANDS_OFF}`,
    ...screens.map(
      (s) =>
        `- ${s.name} (id ${s.id}, ${APP_VIEW[s.app]}): ${s.version ? path.join(design, versionFile(s.id, s.version)) : 'no design'}, states ${s.states.join(', ')}`,
    ),
    ...(screens.some((s) => !s.version)
      ? ['A screen with "no design" only gets its pictures: compare it with nothing and give it no differences.']
      : []),
    '',
    `Take a picture of the real, built screen for every state above, in light and in dark, ${TAKE_PICTURES} Save each as a PNG in ${dir}.`,
    DIFFERENCE_RULE,
    `Then call compare_done. If a picture cannot be taken, say why in "problem" and go on with the others.${last('compare_done')}`,
  ].join('\n');
}

function recapBrief(b: EngineBuild) {
  const spec = specFile(b);
  const { tasks, screens = [] } = b.build;
  const { findings, unchecked } = factsOf(b);
  const left = leftTasks(b);
  const parts = partsOf(b).map((p) => {
    const own = tasks.filter((t) => p.tasks.includes(t.n));
    const works = own.flatMap((t) => (t.step === 'done' && t.works ? [t.works] : []));
    const open = own.filter((t) => left.some((l) => l.task === t.n)).map((t) => t.n);
    return `- ${p.id}${p.name ? `, ${p.name}` : ''}: ${own.length - open.length} of ${own.length} tasks done${open.length ? `, not done: ${open.join(', ')}` : ''}. ${works.join(' ')}`;
  });
  const differ = screens.filter((s) => !s.accepted && s.compared?.differences.length);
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
    ...list(
      'Screens that differ from their drawing. The user sees these too',
      differ.map((s) => s.name),
    ),
  ].join('\n');
}

export async function stepBrief(b: EngineBuild, n: number) {
  const t = b.build.steps?.find((s) => s.n === n);
  if (t?.kind === 'review') return reviewBrief(b, t);
  if (t?.kind === 'compare') return compareBrief(b, t);
  if (t?.kind === 'recap') return recapBrief(b);
  throw new Error(`the build has no step ${n} with an agent`);
}
