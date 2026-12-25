import { type DesignScreen, beforePictures, taskDesigns } from './design.js';
import { DOING, sharedFile, specDesign, taskAfter, taskFiles, taskLines, taskScreens } from './specTasks.js';

// A task's own part of a spec: what belongs to every task, the requirements it names and the notes that concern it.
type Doc = { path: string; text: string };
type Task = { n: number; text: string; open: boolean; lines: string[] };
type Block = { lines: string[]; heading: number };

const REF = /^([A-Z]{0,2})(\d+)(?:\s*(?:to|-)\s*([A-Z]{0,2})(\d+))?(.*)$/;
const MAX_LINE = 160;
const LATEST_NOTES = 1;
const LOOSE_NOTES = 40;

// Sections every task needs, when a task names its requirements and the rest can go.
const SHARED = /\b(rules?|checks?|constraints?|conventions?|when it is done|definition of done)\b/i;

const clip = (s: string) => (s.length > MAX_LINE ? `${s.slice(0, MAX_LINE)}...` : s);

function span(letters: string, from: number, to: number) {
  if (to < from || to - from > 50) return [`${letters}${from}`];
  return Array.from({ length: to - from + 1 }, (_, i) => `${letters}${from + i}`);
}

// The requirements a task names in brackets: "(C2, C4 to C6)", "(A7, server only)" or, without letters, "(16, 19)".
export function taskRefs(text: string) {
  return [...text.matchAll(/\(([^()]*)\)/g)].flatMap(([, inside]) =>
    inside.split(/,|\band\b/).flatMap((part) => {
      const m = REF.exec(part.trim());
      if (!m || (!m[1] && m[5].trim()) || (m[5] && !/^\W/.test(m[5]))) return [];
      return span(m[1], +m[2], +(m[4] ?? m[2]));
    }),
  );
}

const mentions = (text: string) =>
  [...text.matchAll(/\b([A-Z]{1,2})(\d+)\b(?:\s+to\s+([A-Z]{1,2})(\d+)\b)?/g)].flatMap((m) =>
    span(m[1], +m[2], m[3] === m[1] ? +m[4] : +m[2]),
  );

// The requirement a block opens with: "**C1. ...", "- **M3, ...", "### V8", "| C1 |" or "16. ...".
function opens(line: string) {
  const letters = /^\s*(?:#+|[-*+|]|\d+[.)])?\s*\**([A-Z]{1,2}\d+)\b/.exec(line)?.[1];
  return letters ?? /^(\d+)[.)]\s/.exec(line)?.[1];
}

const STARTS = /^(?:[-*+|]|\d+[.)]|\*\*[A-Z]{1,2}\d)/;

function blocks(lines: { line: string; code: boolean }[]) {
  const out: Block[] = [];
  let open = false;
  for (const { line, code } of lines) {
    const heading = code ? 0 : (/^(#+)\s/.exec(line)?.[1].length ?? 0);
    const blank = !line.trim();
    const last = out.at(-1);
    const follows = code || blank || (!heading && !STARTS.test(line) && (open || /^\s/.test(line)));
    if (follows && last && !last.heading) last.lines.push(line);
    else if (!blank) out.push({ lines: [line], heading });
    open = !blank && !heading;
  }
  return out;
}

// The blocks that pass, each under the headings it stands below. A requirement in a heading goes for its whole section.
type Ids = { own: string[]; named: string[]; titles: string[] };
function pick(all: Block[], keep: (ids: Ids, b: Block) => boolean, known: Set<string>) {
  const out: string[] = [];
  let path: { b: Block; own: string[]; shown: boolean }[] = [];
  const isKnown = (id: string) => known.has(id);
  const kept = (b: Block) => {
    const own = [opens(b.lines[0]) ?? ''].filter(isKnown);
    const section = path.filter((h) => h.own.length).at(-1)?.own ?? [];
    const titles = path.filter((h) => h.b.heading > 1).map((h) => h.b.lines[0]);
    const named = mentions(b.lines.join('\n')).filter(isKnown);
    return keep({ own: own.length ? own : section, named, titles }, b);
  };
  for (const b of all) {
    if (b.heading) {
      path = path.filter((h) => h.b.heading < b.heading);
      path.push({ b, own: mentions(b.lines[0]).filter(isKnown), shown: false });
    } else if (kept(b)) {
      for (const h of path.filter((x) => !x.shown)) {
        out.push('', ...h.b.lines);
        h.shown = true;
      }
      out.push(...b.lines);
    }
  }
  return out;
}

function splitTasks(markdown: string) {
  const tasks: Task[] = [];
  const rest: { line: string; code: boolean }[] = [];
  let task: Task | null = null;
  for (const { line, m, code } of taskLines(markdown)) {
    if (m) {
      task = { n: tasks.length + 1, text: m[2].replace(DOING, ''), open: m[1] === ' ', lines: [] };
      tasks.push(task);
    } else if (task && /^\s+\S/.test(line)) task.lines.push(line);
    else {
      task = null;
      rest.push({ line, code });
    }
  }
  return { tasks, rest };
}

// The spec's own detail files, such as `werk-parts/memory.md`.
export const linkedParts = (markdown: string) => [
  ...new Set([...markdown.matchAll(/`((?:[\w-]+\/)+[\w.-]+\.md)`/g)].map((m) => m[1])),
];

function notesFor(notes: string, n: number, refs: Set<string>) {
  const sections = notes.split(/^(?=## )/m).filter((s) => s.startsWith('## '));
  if (!sections.length) return notes.trim().split('\n').slice(-LOOSE_NOTES);
  const mine = new RegExp(`\\bTask ${n}\\b`, 'i');
  const kept: string[] = [];
  sections.forEach((s, i) => {
    const [title, ...lines] = s.trimEnd().split('\n');
    const whole = i >= sections.length - LATEST_NOTES || mine.test(title) || mentions(title).some((id) => refs.has(id));
    const found = whole ? lines : lines.filter((l) => mine.test(l) || mentions(l).some((id) => refs.has(id)));
    if (found.length) kept.push('', `#${title}`, ...found);
  });
  return kept;
}

// Every task by its place, with the files it names and the tasks it comes after.
export const taskList = (markdown: string) =>
  splitTasks(markdown).tasks.map(({ n, text, open, lines }) => ({
    n,
    text,
    open,
    files: taskFiles(lines),
    after: taskAfter(lines),
    screens: taskScreens(lines).map((s) => s.name),
  }));

const LABEL = /^\s*\**(Files|Screens|After|Spec|What|Subtasks|Done when):\**\s*/i;
const PLAIN = /^(?!\s|[-*+|>#]|\d+[.)]\s|`{3}|~{3})/;

// A spec keeps no blank line inside a task, so a line after a finished sentence starts a new paragraph.
function prose(lines: string[]) {
  let fence = false;
  let out = '';
  lines.forEach((l, i) => {
    const last = lines[i - 1];
    const apart = !fence && last && PLAIN.test(last) && PLAIN.test(l) && /[.!?:]$/.test(last);
    if (/^\s*(`{3}|~{3})/.test(l)) fence = !fence;
    out += `${i ? (apart ? '\n\n' : '\n') : ''}${l}`;
  });
  return out.trim();
}

// "1. **Its name** what to build" under "Subtasks:".
const subtasksOf = (lines: string[]) =>
  lines.flatMap((l) => {
    const m = /^\s*\d+\.\s+\*\*(.+?)\*\*\s*(.*)$/.exec(l);
    return m ? [{ name: m[1], what: m[2] }] : [];
  });

// What each task does, its subtasks and how it is checked, by its place in the spec's list.
export const taskTexts = (markdown: string) =>
  splitTasks(markdown).tasks.map(({ lines }) => {
    const said: Record<string, string[]> = {};
    let label = '';
    for (const l of lines) {
      const m = LABEL.exec(l);
      if (m) label = m[1].toLowerCase();
      const text = m ? l.slice(m[0].length) : l.replace(/^ {1,2}/, '');
      said[label] = [...(said[label] ?? []), text.trimEnd()];
    }
    const what = prose(said.what ?? []);
    const done = prose(said['done when'] ?? []);
    const subtasks = subtasksOf(said.subtasks ?? []);
    return { ...(what && { what }), ...(subtasks.length > 0 && { subtasks }), ...(done && { done }) };
  });

// An open task by its place, whether it names its files, and the open tasks it shares one with.
export type OpenTask = { n: number; named: boolean; clashes: { n: number; file: string }[] };

export function openTasks(markdown: string): OpenTask[] {
  const open = splitTasks(markdown)
    .tasks.filter((t) => t.open)
    .map((t) => ({ n: t.n, files: taskFiles(t.lines) }));
  return open.map(({ n, files }) => ({
    n,
    named: files.length > 0,
    clashes: open.flatMap((o) => {
      const file = o.n === n ? undefined : sharedFile(files, o.files);
      return file ? [{ n: o.n, file }] : [];
    }),
  }));
}

// The tasks to start now, in the spec's order: at most `room`, and none that shares a file with one that runs.
export function startNow(open: OpenTask[], running: number[], room: number) {
  const taken = [...running];
  const start: number[] = [];
  for (const t of open) {
    if (start.length >= room) break;
    if (taken.includes(t.n) || t.clashes.some((c) => taken.includes(c.n))) continue;
    taken.push(t.n);
    start.push(t.n);
  }
  return start;
}

// The screens without a design that this task is the first to change, so what they look like before can be kept.
function firstOn(tasks: Task[], n: number, screens: DesignScreen[]) {
  const names = (t: Task) => taskScreens(t.lines).map((s) => s.name.toLowerCase());
  return screens.filter((s) => tasks.find((t) => names(t).includes(s.name.toLowerCase()))?.n === n);
}

// screens: the build's list of screens, so a task that changes one gets the path of its approved design.
// before: those that need a picture from before the build, and the full path of the design's folder it goes in.
export function taskPart(
  spec: Doc,
  notes: Doc,
  parts: Doc[],
  n: number,
  screens: DesignScreen[] = [],
  before?: { dir: string; screens: DesignScreen[] },
) {
  const { tasks, rest } = splitTasks(spec.text);
  const task = tasks.find((t) => t.n === n);
  if (!task) return '';
  const refs = new Set(taskRefs(task.text));
  const known = new Set(tasks.flatMap((t) => taskRefs(t.text)));
  const found = new Set<string>();
  const general = pick(
    blocks(rest),
    ({ own, named, titles }) => {
      const mine = own.filter((id) => refs.has(id));
      for (const id of mine) found.add(id);
      if (own.length) return mine.length > 0;
      if (named.length) return named.some((id) => refs.has(id));
      return !refs.size || !titles.length || titles.some((t) => SHARED.test(t));
    },
    known,
  );
  const detail = parts.flatMap((p) => {
    const lines = pick(
      blocks(taskLines(p.text)),
      ({ own, named }, b) => {
        const mine = own.filter((id) => /^[A-Z]/.test(id) && refs.has(id));
        for (const id of mine) found.add(id);
        return mine.length > 0 || (b.lines[0].startsWith('|') && named.some((id) => refs.has(id)));
      },
      known,
    );
    return lines.length ? ['', `## From ${p.path}`, ...lines] : [];
  });
  const missing = [...refs].filter((id) => !found.has(id));
  const slug = specDesign(spec.text);
  const designs = slug ? taskDesigns(slug, screens, taskScreens(task.lines)) : [];
  const first = before ? firstOn(tasks, n, before.screens) : [];
  const others = tasks.filter((t) => t.open && t.n !== n).map((t) => `- Task ${t.n}: ${clip(t.text)}`);
  return `${[
    `# Task ${n} of ${tasks.length}`,
    '',
    task.text,
    ...task.lines,
    '',
    `Made from ${spec.path} and ${notes.path}. What belongs to other tasks is left out.`,
    ...(missing.length
      ? [
          `Not found by name: ${missing.join(', ')}. Search for them in ${[spec, ...parts].map((p) => p.path).join(', ')}.`,
        ]
      : []),
    ...(designs.length
      ? [
          '',
          '## Approved design',
          'Read it before you build the screen, and match it in every state and both themes.',
          ...designs,
        ]
      : []),
    ...(before && first.length ? ['', '## Before picture', ...beforePictures(before.dir, first)] : []),
    ...(others.length ? ['', '## Other open tasks', ...others] : []),
    '',
    '## From the spec',
    ...general,
    ...detail,
    ...(notes.text.trim() ? ['', '## From the notes', ...notesFor(notes.text, n, refs)] : []),
  ]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()}\n`;
}
