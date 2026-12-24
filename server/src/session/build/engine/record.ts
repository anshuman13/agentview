import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { notesPath } from '../../../../../shared/build/build.js';
import { designDir, oneLine, sentBackTask } from '../../../../../shared/build/design.js';
import { addTasks, boxes, markAside, tickTask, withDesign } from '../../../../../shared/build/specTasks.js';
import { taskList } from '../../../../../shared/build/taskPart.js';
import { specFile } from './brief.js';
import type { EngineBuild } from './runner.js';
import type { Adding, Command, NewTask } from './types.js';

export const LOOK = 'Look for more work that serves the goal';

// The open tasks after the ones the build knows, such as those an agent or you wrote in the spec.
export async function unknownTasks(b: EngineBuild): Promise<NewTask[]> {
  const list = taskList(await readFile(specFile(b), 'utf8')).slice(b.build.tasks.length);
  return list
    .filter((t) => t.open)
    .map(({ text, files, after, screens }) => ({
      text,
      files,
      after,
      screens,
      ...(text === LOOK && { more: true as const }),
    }));
}

// Puts a task at the end of the spec's list, where its place is its number in the build.
export async function addToSpec(b: EngineBuild, text: string, files: string[]) {
  const file = specFile(b);
  const line = text.replace(/\s+/g, ' ').trim();
  const under = files.length ? `\n  Files: ${files.map((f) => `\`${f}\``).join(', ')}` : '';
  await writeFile(file, addTasks(await readFile(file, 'utf8'), [`${line}${under}`]));
}

// Puts the tasks of added features at the end of the spec's list, and the folder of their drawings when it names none.
export async function joinSpec(b: EngineBuild, tasks: string[], design?: string) {
  const file = specFile(b);
  const spec = await readFile(file, 'utf8');
  await writeFile(file, addTasks(design ? withDesign(spec, designDir(design)) : spec, tasks));
}

// How much of a failed check's output its task gets.
const SAID = 1500;

function textOf(b: EngineBuild, a: Adding) {
  if ('text' in a) {
    const said = a.detail && `\n  The end of its output: ${oneLine(a.detail).slice(-SAID)}`;
    return `${oneLine(a.text)}${said ?? ''}`;
  }
  const s = b.build.screens?.find((x) => x.id === a.screen);
  if (!s) throw new Error(`the build has no screen ${a.screen}`);
  const { version, ...screen } = s;
  return sentBackTask('', { ...a, slug: b.design ?? '', screen, version });
}

// Puts what a check or review, or you, ask for at the end of the spec's list. It can run twice, so it looks first.
// Returns each one's text there.
export async function addItems(b: EngineBuild, items: Adding[]) {
  const file = specFile(b);
  const there = (await unknownTasks(b)).map((t) => t.text);
  const out = [];
  for (const a of items) {
    const [text, ...under] = textOf(b, a).split('\n');
    if (!there.includes(text)) {
      const files = a.files.length ? [`  Files: ${a.files.map((f) => `\`${f}\``).join(', ')}`] : [];
      await writeFile(file, addTasks(await readFile(file, 'utf8'), [[text, ...files, ...under].join('\n')]));
    }
    out.push({ id: a.id, text });
  }
  return out;
}

export async function saveAside(b: EngineBuild, task: number, why?: string) {
  const file = specFile(b);
  const spec = await readFile(file, 'utf8');
  const next = markAside(spec, task, why);
  if (next !== spec) await writeFile(file, next);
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
