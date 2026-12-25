import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { notesPath } from '../../../../../shared/build/build.js';
import { linkedParts, taskPart } from '../../../../../shared/build/taskPart.js';
import { onDisk } from '../../../workspace/mekk.js';
import type { EngineBuild } from './runner.js';
import { settledBrief } from './settled.js';
import { lacksPackages, treeOf } from './lane/trees.js';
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

// What the agent is to do now, of a task with subtasks.
const now = (piece: string) =>
  piece
    ? ` The task has subtasks, and Mekk gives them to you one at a time. Build only ${piece}, now. What is before it is done and committed.`
    : '';

// Goes before the brief of a fix, in the chat that built what is wrong.
export const FIX_BRIEF =
  'What you built in this chat was tested, and something is wrong. You fix it here, as a new task. Files may have changed since. ';

// piece: the subtask it is at.
export async function taskBrief(b: EngineBuild, n: number, piece = '') {
  const part = await writePart(b, n);
  const spec = treeOf(b, n) ? specFile(b) : b.spec;
  const { command } = b.build.check;
  const checks = command
    ? `runs \`${command}\` on what you changed, so do not run that yourself. It sends back an error, or `
    : '';
  return `Task ${n} of ${b.build.tasks.length} of a build. Read ${part}, which holds what this task needs from the spec and the notes. If something is missing there, search ${spec} and ${notesPath(spec)} for it by name; do not read them whole.${await place(b, n)} Do only this task.${now(piece)} When it is finished, call task_done. Mekk then ${checks}commits it${piece ? ' and gives you the next subtask' : ''}. Do not push. Start no app, emulator or test server and take no pictures: the finished feature is tested later. Give every command that can hang a time limit of 2 minutes or less. Do not edit the spec or its notes. If you need a decision from the user or cannot go on, call task_blocked. Only you make these two calls, never a helper.${settledBrief(b.settled?.[n])}`;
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
export function resumeBrief(why: ResumeWhy, message: boolean, piece = '') {
  const cut = CUT[why];
  if (!cut) return message ? '' : 'Go on with the task.';
  const at = piece ? ` You are at ${piece}. Call task_done when it is finished: Mekk checks and commits it.` : '';
  return `${cut} A command that ran then may have stopped halfway: look at git status and what it left, then go on with the task where you were.${at}`;
}
