import { MEKK_DIR, OLD_DIR } from '../workspace/mekk.js';

export type SpecTask = { n: number; text: string; done: boolean; doing: boolean };

const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX~])\]\s+(.+?)\s*$/;
// " (in progress)" or, with the step it is on, " (in progress: build, round 2, 2 of 9 failed)".
export const DOING = / \(in progress(?::\s*([^)]*))?\)$/;
// Where specs are written, newest folder first; the older ones stay readable.
export const SPEC_DIRS = [`${MEKK_DIR}/specs`, `${OLD_DIR}/specs`, '.claude/specs'];
const SPEC_PATH = /(^|\/)\.(mekk|agentview|claude|kiro)\/specs\/.+\.(md|markdown|mdx)$/i;

export const isSpecPath = (path: string) => SPEC_PATH.test(path);

export const specSlug = (path: string) =>
  /(?:^|\/)\.kiro\/specs\/([^/]+)\//.exec(path)?.[1] ?? path.slice(path.lastIndexOf('/') + 1).replace(/\.\w+$/, '');

// Each line of a spec with its checkbox match, fenced code never matching. A [~] task is set aside.
export function taskLines(markdown: string) {
  const lines: { line: string; m: RegExpExecArray | null; code: boolean }[] = [];
  let fence = '';
  for (const line of markdown.split(/\r?\n/)) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) fence = !fence ? mark : mark[0] === fence[0] && mark.length >= fence.length ? '' : fence;
    const code = Boolean(fence || mark);
    lines.push({ line, m: code ? null : TASK.exec(line), code });
  }
  return lines;
}

export function specTasks(markdown: string): SpecTask[] {
  const tasks: SpecTask[] = [];
  for (const { m } of taskLines(markdown)) {
    if (m && m[1] !== '~') {
      const done = m[1] !== ' ';
      const doing = !done && DOING.test(m[2]);
      tasks.push({ n: tasks.length + 1, text: m[2].replace(DOING, ''), done, doing });
    }
  }
  return tasks;
}

// The checkbox lines with their place in the spec's list, set aside tasks counted.
export const boxes = (markdown: string) =>
  taskLines(markdown)
    .flatMap(({ m }) => (m ? [m] : []))
    .map((m, i) => ({ n: i + 1, text: m[2].replace(DOING, ''), done: m[1] !== ' ' && m[1] !== '~' }));

// A path in backticks, or a bare one with a slash or an extension.
const PATHS = /`([^`]+)`|((?:[\w.@-]+\/)+[\w.@*-]*|[\w-]+\.[a-z]\w*)/gi;

// What stands after a label such as "Files:" under a task, up to the next label.
function labelled(under: string[], label: 'Files' | 'Screens' | 'After') {
  const start = new RegExp(`^\\s*\\**${label}:\\**`, 'i');
  const from = under.findIndex((l) => start.test(l));
  if (from < 0) return '';
  const after = under.slice(from + 1);
  const next = after.findIndex((l) => /^\s*(?:[-*+]\s|\**[A-Z][\w ]*:)/.test(l));
  return [under[from].replace(start, ''), ...(next < 0 ? after : after.slice(0, next)).map((l) => l.trim())].join(' ');
}

// The places of the tasks it comes after, from "After: task 2, task 5" under it.
export const taskAfter = (under: string[]) =>
  [...labelled(under, 'After').matchAll(/\btasks?\s+(\d+)/gi)].map((m) => Number(m[1]));

// The files and folders on the "Files:" line under a task. What stands in brackets explains a file and is left out.
export function taskFiles(under: string[]) {
  const text = labelled(under, 'Files').replace(/\([^()]*\)/g, '');
  // A pattern such as src/*.ts stands for its folder.
  const paths = [...text.matchAll(PATHS)].map((m) =>
    (m[1] ?? m[2])
      .trim()
      .replace(/^\.\//, '')
      .replace(/(?:^|\/)[^/]*\*.*$/, '')
      .replace(/\/+$/, ''),
  );
  return [...new Set(paths.filter(Boolean))];
}

// The screens on the "Screens:" line under a task, each with the approved version it names: "Memory (design v3), Hub (small)".
export function taskScreens(under: string[]): { name: string; version?: number; small?: boolean }[] {
  return labelled(under, 'Screens')
    .split(/,(?![^()]*\))/)
    .flatMap((part) => {
      const text = part.trim().replace(/\.$/, '');
      const note = /\s*\(((?:design v\d+|new|layout|small)\b[^()]*)\)$/i.exec(text);
      const name = (note ? text.slice(0, note.index) : text).replace(/`/g, '').trim();
      const version = Number(/\bdesign v(\d+)/i.exec(note?.[1] ?? '')?.[1] ?? 0);
      const small = /^small\b/i.test(note?.[1] ?? '');
      return name && !/^none$/i.test(name) ? [{ name, ...(version && { version }), ...(small && { small }) }] : [];
    });
}

// The screens of every task of a spec.
export function specScreens(markdown: string) {
  const tasks: string[][] = [];
  let under: string[] | null = null;
  for (const { line, m } of taskLines(markdown)) {
    if (m) {
      under = [];
      tasks.push(under);
    } else if (under && /^\s+\S/.test(line)) under.push(line);
    else under = null;
  }
  return tasks.flatMap(taskScreens);
}

// The spec with its "Design:" line, put after "Final check:" or else after its title when the agent left it out.
export function withDesign(markdown: string, dir: string) {
  if (specDesign(markdown)) return markdown;
  const lines = taskLines(markdown);
  const place = (start: RegExp) => lines.findIndex((l) => !l.code && start.test(l.line));
  const at = [place(/^\**Final check:/i), place(/^\**Goal:/i), place(/^#\s/)].find((i) => i >= 0) ?? -1;
  const all = lines.map((l) => l.line);
  all.splice(at + 1, 0, `Design: ${dir}`);
  return all.join('\n');
}

// The slug on the "Design: .mekk/designs/<slug>" line of a spec.
export function specDesign(markdown: string) {
  for (const { line, code } of taskLines(markdown)) {
    const slug = code
      ? undefined
      : /^\**Design:\**\s*`?\.(?:mekk|agentview)\/designs\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?`?\.?\s*$/i.exec(line)?.[1];
    if (slug) return slug;
  }
  return null;
}

// The first file or folder both name, a file inside a named folder included.
export const sharedFile = (a: string[], b: string[]) =>
  a.flatMap((x) => b.flatMap((y) => (x === y || x.startsWith(`${y}/`) ? [x] : y.startsWith(`${x}/`) ? [y] : [])))[0];

// The tasks set aside as [~], with the reason in the brackets at the end.
export function splitReason(text: string) {
  const m = / \(([^()]*)\)$/.exec(text);
  return { text: (m ? text.slice(0, m.index) : text).replace(DOING, ''), why: m?.[1] ?? 'Set aside' };
}

export const setAside = (markdown: string) =>
  taskLines(markdown).flatMap(({ m }) => (m?.[1] === '~' ? [splitReason(m[2])] : []));

// The "Final check: `bun run check`" line of a spec. "Final check: skip" leaves out the check and the review.
export function finalCheck(markdown: string): { command?: string; skip?: boolean } {
  for (const { line, code } of taskLines(markdown)) {
    const value = code ? undefined : /^\**Final check:\**\s*(.+?)\s*$/i.exec(line)?.[1];
    if (!value) continue;
    const command = /^`([^`]+)`\.?$/.exec(value)?.[1].trim();
    return command ? { command } : /^skip\b/i.test(value) ? { skip: true } : {};
  }
  return {};
}

// The spec with open tasks added after its last one.
export function addTasks(markdown: string, tasks: string[]) {
  const lines = taskLines(markdown);
  let at = lines.map((l) => Boolean(l.m)).lastIndexOf(true) + 1;
  while (at > 0 && at < lines.length && /^\s+\S/.test(lines[at].line)) at++;
  const all = lines.map((l) => l.line);
  all.splice(at || all.length, 0, ...tasks.map((t) => `- [ ] ${t}`));
  return all.join('\n');
}

// The spec with the task at that place ticked, set aside tasks counted.
export function tickTask(markdown: string, n: number) {
  let at = 0;
  return taskLines(markdown)
    .map(({ line, m }) =>
      m && ++at === n
        ? line
            .replace(/\[[ ~]\]/, '[x]')
            .trimEnd()
            .replace(DOING, '')
        : line,
    )
    .join('\n');
}

// The spec with the open task at that place set aside as [~] with the reason, or without one open again.
export function markAside(markdown: string, n: number, reason?: string) {
  let at = 0;
  return taskLines(markdown)
    .map(({ line, m }) => {
      if (!m || ++at !== n || m[1] !== (reason ? ' ' : '~')) return line;
      const text = line.trimEnd().replace(DOING, '');
      if (!reason) return text.replace('[~]', '[ ]').replace(/ \([^()]*\)$/, '');
      return `${text.replace('[ ]', '[~]')} (${reason.replace(/[()\s]+/g, ' ').trim()})`;
    })
    .join('\n');
}

// The spec with its first unticked task set aside as [~] with the reason, so the run goes on to the next one.
export function skipFirstTask(markdown: string, reason: string) {
  let skipped = false;
  return taskLines(markdown)
    .map(({ line, m }) => {
      if (skipped || m?.[1] !== ' ') return line;
      skipped = true;
      return `${line.trimEnd().replace('[ ]', '[~]').replace(DOING, '')} (${reason})`;
    })
    .join('\n');
}

export const SPEC_START = 'Write a spec for the request below in ';

export const specPrompt = (request: string) =>
  `${SPEC_START}.mekk/specs/<slug>.md with three sections: Requirements (each starts its line with a short id such as R1, and has testable acceptance criteria), Design, and Tasks (\`- [ ]\` lines, each one small step). Say exactly what is meant: when the request can be read in two ways, ask me first. A task line names one outcome and ends with the ids it covers, as in "(R1, R3)". Indented under it: "Files:" with the files it changes, "Screens:" with each screen it changes by name, if any, and "Done when:" with the check that proves it. Never write "every changed screen", "the docs" or "final checks" as a task: each task updates its own docs and takes its own pictures. When the change has a process or flow of three or more steps, put one Mermaid flowchart of it (at most about 15 nodes, labels of a few words) at the top of Design. Do not change any code; stop for review when the spec is written. When the tasks are done later, tick each box right after finishing it (one edit per task) and mark the one you are on with " (in progress)".\n\nRequest: ${request}`;

export const SPEC_REVIEW_COMMAND = 'spec-review';

export const specReviewPrompt = (path: string) =>
  `Review the spec at ${path} with two subagents started in parallel. Give each only the spec path and its brief below, and pass nothing from this chat.\n\n(a) Cold reader: open no file but the spec. Read it as someone who has never seen this repo or chat, and list each place you had to guess: a term, file, behaviour or number the spec does not pin down.\n\n(b) Readiness: check every file path, function or type name, route and test command the spec names against the repo, and list what is missing or different.\n\nThen call mcp__agentview__report_findings once with all findings from both, each with file = the repo-relative path of the spec, line = the spec line it concerns, summary, failure_scenario = what the spec should say, and category "guess" or "readiness". Pass an empty list when both are clean. Do not edit the spec.`;
