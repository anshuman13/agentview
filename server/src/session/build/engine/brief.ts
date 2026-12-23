import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { TESTING, hhmm, notesPath } from '../../../../../shared/build/build.js';
import { designDir } from '../../../../../shared/build/design.js';
import { linkedParts, taskPart } from '../../../../../shared/build/taskPart.js';
import { onDisk } from '../../../workspace/mekk.js';
import type { EngineBuild } from './runner.js';
import { screensOf, shotsDir } from './screens.js';
import { lacksPackages, treeOf } from './trees.js';
import type { ResumeWhy } from './types.js';

const textOf = (file: string) => readFile(file, 'utf8').catch(() => '');

export const specFile = (b: Pick<EngineBuild, 'cwd' | 'spec'>) => onDisk(path.resolve(b.cwd, b.spec));

// What the task needs from the spec and the notes, in <slug>.tasks/<place>.md. Returns that file.
async function writePart(b: EngineBuild, n: number) {
  const file = specFile(b);
  const text = await readFile(file, 'utf8');
  const notes = { path: notesPath(b.spec), text: await textOf(notesPath(file)) };
  const parts = [];
  for (const rel of linkedParts(text)) {
    const found = await textOf(path.join(path.dirname(file), rel));
    if (found) parts.push({ path: path.join(path.dirname(b.spec), rel), text: found });
  }
  const dir = file.replace(/\.\w+$/, '.tasks');
  await mkdir(dir, { recursive: true });
  const out = path.join(dir, `${n}.md`);
  const screens = b.build.screens ?? [];
  const undrawn = screens.filter((s) => !s.version && s.change !== 'new');
  const before = b.design ? { dir: onDisk(path.join(b.home, designDir(b.design))), screens: undrawn } : undefined;
  await writeFile(out, taskPart({ path: b.spec, text }, notes, parts, n, screens, before));
  return out;
}

async function place(b: EngineBuild, n: number) {
  const tree = treeOf(b, n);
  if (!tree) return '';
  const install = (await lacksPackages(tree))
    ? ' Its packages are not installed yet: install them first, in the background and with a time limit.'
    : '';
  return ` You work in a git worktree of your own, ${tree.dir}, on the branch ${tree.branch}. Stay on that branch.${install} Other tasks run at the same time, and the build merges and checks your commits itself. Never write to ${b.cwd} or change its branch, and merge only a commit that the build names.`;
}

// How this project takes pictures is in its own rules, which the agent has.
export const TAKE_PICTURES =
  "in the way this project's AGENTS.md or CLAUDE.md says pictures are taken. Never use a picture of the drawing. Do not end your turn while a command still takes pictures.";

async function pictures(b: EngineBuild, n: number) {
  const screens = screensOf(b, n);
  if (!screens.length) return '';
  const dir = shotsDir(b, n);
  await mkdir(dir, { recursive: true });
  return ` This task changes ${screens.map((s) => s.name).join(', ')}. As soon as such a screen works, take a picture of the real one filled with content, in light and in dark, ${TAKE_PICTURES} Save them as PNG in ${dir} and hand them in with screen_done: the user sees them in place of the drawing.`;
}

// A task that finds more work once every task is done. The build reads what it adds to the spec.
function moreBrief(b: EngineBuild, n: number) {
  const { until } = b.build;
  const spec = specFile(b);
  return `Task ${n} of a build. Every other task in ${spec} is done${until ? ` and there is time until ${hhmm(until)}` : ''}. Read the spec's goal and ${notesPath(spec)}, check what was built, and find more work that serves the goal: bugs, rough edges, missing pieces, next steps. Add 1 to 3 new "- [ ]" tasks after the last one in the spec's list, each with "Files:" and "Done when:" indented under it, and change nothing else in the spec or the code. If nothing worthwhile is left, add none. Then call task_done and say in no_commit that this task only looks for work.`;
}

export async function taskBrief(b: EngineBuild, n: number) {
  if (b.build.tasks[n - 1]?.more) return moreBrief(b, n);
  const part = await writePart(b, n);
  const spec = treeOf(b, n) ? specFile(b) : b.spec;
  return `Task ${n} of ${b.build.tasks.length} of a build. Read ${part}, which holds what this task needs from the spec and the notes. If something is missing there, search ${spec} and ${notesPath(spec)} for it by name; do not read them whole.${await place(b, n)}${await pictures(b, n)} Do only this task: make the change, test it, and commit without pushing. ${TESTING} Give every command that can hang (network, scripts, SDK queries) a time limit of 2 minutes or less. Do not edit the spec or its notes: the build ticks the task and writes your summary there. Take as many turns as you need. When the work is committed, call task_done. If you need a decision from the user or cannot go on, call task_blocked. Only these two calls end the task, and only you make them, never a helper.`;
}

const CUT: Partial<Record<ResumeWhy, string>> = {
  limit: 'The usage limit cut you off, and it has reset.',
  crash: 'The connection or your process was lost.',
  restart: 'Mekk restarted.',
  stall:
    'You showed no activity for 8 minutes, so you were stopped. Give a command that can hang a time limit, and let a long one print its progress.',
  paused: 'The build was paused, and it goes on now.',
};

// The session still holds the brief, so this only says what happened. A message for the agent stands for itself.
export function resumeBrief(why: ResumeWhy, message: boolean) {
  const cut = CUT[why];
  if (!cut) return message ? '' : 'Go on with the task.';
  return `${cut} A command that ran then may have stopped halfway: look at git status and what it left, then go on with the task where you were.`;
}
