import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { TESTING, notesPath } from '../../../../../shared/build/build.js';
import { linkedParts, taskPart, taskTexts } from '../../../../../shared/build/taskPart.js';
import { onDisk } from '../../../workspace/mekk.js';
import type { EngineBuild } from './runner.js';
import { settledBrief } from './settled.js';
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
  await writeFile(out, taskPart({ path: b.spec, text }, notes, parts, n, screens));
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

// One agent builds a task with all its subtasks. A new agent goes on after those that are done.
async function subtasks(b: EngineBuild, n: number) {
  if (!taskTexts(await textOf(specFile(b)))[n - 1]?.subtasks) return '';
  const { ticked = [] } = b.build.tasks[n - 1];
  const done = ticked.length ? ` Done already: ${ticked.join(', ')}. Their commits are on the branch.` : '';
  return ` It has subtasks. Build them yourself, one after the other in their order, commit each on its own and then call subtask_done with its number.${done} After each one, compile what it changed and run the tests for it, so that an error shows while you still know the code. Run the checks once, after the last one.`;
}

export async function taskBrief(b: EngineBuild, n: number) {
  const part = await writePart(b, n);
  const spec = treeOf(b, n) ? specFile(b) : b.spec;
  return `Task ${n} of ${b.build.tasks.length} of a build. Read ${part}, which holds what this task needs from the spec and the notes. If something is missing there, search ${spec} and ${notesPath(spec)} for it by name; do not read them whole.${await place(b, n)} Do only this task, and commit without pushing.${await subtasks(b, n)} ${TESTING} Give every command that can hang (network, scripts, SDK queries) a time limit of 2 minutes or less. Do not edit the spec or its notes: the build ticks the task and writes your summary there. Take as many turns as you need. When the work is committed, call task_done. If you need a decision from the user or cannot go on, call task_blocked. Only these two calls end the task, and only you make them, never a helper.${settledBrief(b.settled?.[n])}`;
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
