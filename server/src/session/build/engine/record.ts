import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { notesPath } from '../../../../../shared/build/build.js';
import { addTasks, boxes, tickTask } from '../../../../../shared/build/specTasks.js';
import { taskList } from '../../../../../shared/build/taskPart.js';
import { specFile } from './brief.js';
import type { EngineBuild } from './runner.js';
import type { Command, NewTask } from './types.js';

export const LOOK = 'Look for more work that serves the goal';

// The open tasks after the ones the build knows, such as those an agent or you wrote in the spec.
export async function unknownTasks(b: EngineBuild): Promise<NewTask[]> {
  const list = taskList(await readFile(specFile(b), 'utf8')).slice(b.build.tasks.length);
  return list
    .filter((t) => t.open)
    .map(({ text, files, after }) => ({ text, files, after, ...(text === LOOK && { more: true as const }) }));
}

// Puts a task at the end of the spec's list, where its place is its number in the build.
export async function addToSpec(b: EngineBuild, text: string, files: string[]) {
  const file = specFile(b);
  const line = text.replace(/\s+/g, ' ').trim();
  const under = files.length ? `\n  Files: ${files.map((f) => `\`${f}\``).join(', ')}` : '';
  await writeFile(file, addTasks(await readFile(file, 'utf8'), [`${line}${under}`]));
}

// Ticks the task in the spec and adds its section to the notes. It can run twice for one task, so it looks first.
export async function saveTask(b: EngineBuild, c: Extract<Command, { kind: 'save' }>) {
  const file = specFile(b);
  const spec = await readFile(file, 'utf8');
  const name = boxes(spec).find((t) => t.n === c.task)?.text;
  if (name === undefined) throw new Error(`the spec has no task ${c.task}`);
  const notes = await readFile(notesPath(file), 'utf8').catch(() => '');
  if (!new RegExp(`^## Task ${c.task}:`, 'm').test(notes)) {
    const title = [`## Task ${c.task}: ${name}`, ...c.commits].join(', ');
    const lines = [c.summary, ...(c.works ? [`Works now: ${c.works}`] : [])].flatMap((t) => t.split('\n'));
    const list = lines.filter((l) => l.trim()).map((l) => `- ${l.replace(/^\s*[-*]\s+/, '')}`);
    await appendFile(
      notesPath(file),
      `${notes ? `${notes.endsWith('\n') ? '' : '\n'}\n` : ''}${title}\n${list.join('\n')}\n`,
    );
  }
  const ticked = tickTask(spec, c.task);
  if (ticked !== spec) await writeFile(file, ticked);
}
