import type { ChatRun, FinalCheck } from '../protocol.js';
import { clock } from '../util.js';
import { ALL_DONE, notesPath } from './build.js';
import { boxes, finalCheck, setAside, specTasks } from './specTasks.js';

// The end of a build: one turn that checks and reviews, then a recap whose parts the server fills in.

export const MAX_FIXES = 3;
const MAX_TEXT = 160;
const FINDING = /^\W*Finding \((serious|minor)\)\W*:\W*(.+)$/gim;
// "Screen (new): Archive": a screen the diff adds or lays out anew.
const SCREEN = /^\W*Screen \((new|layout)\)\W*:\W*(.+?)[\s.`*]*$/gim;
const FIX = 'Fix from the final check:';

const short = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1).trimEnd()}…` : text);

export const REVIEW_RULE =
  'Commits that belong to other work are not yours to review. Look for bugs, security problems, missed edge cases, broken existing behaviour and requirements that are not met. Skip style and naming, check each problem against the code, and drop what you cannot confirm.';

// screens: the names of the build's list, for a build that ends with Compare.
export function checkBrief(
  spec: string,
  command: string | undefined,
  base: string | undefined,
  again: boolean,
  screens?: string[],
) {
  const run = command
    ? `Run \`${command}\` in this chat's folder exactly as written, with nothing before or after it, because its result is read from that call. If it can take more than a minute, run it in the background${again ? '' : ' and review meanwhile'}; you may end your turn while it runs and are woken when it ends. Do not repair what fails.`
    : '';
  if (again)
    return `Build run: the tasks since the final check are done. ${run} Then say in one sentence what it gave. Change no code.`;
  const diff = base ? `\`git diff ${base}..HEAD\`` : 'the commits named in the notes';
  const known = screens?.length ? ` Use the name on this list when the screen is there: ${screens.join(', ')}.` : '';
  const list = screens
    ? ` Also list every page, dialog or panel this diff adds or whose parts it moves, adds or removes, one line each: "Screen (new): <name>" or "Screen (layout): <name>".${known} Leave out a change that keeps the layout.`
    : '';
  return `Build run: every task is finished. This is the final check and review; change no code, no spec and no notes. ${run}${run ? ' ' : ''}Review the whole change of this run, ${diff}, against ${spec} and ${notesPath(spec)}. ${REVIEW_RULE} End your reply with one line per problem before the ROUND line: "Finding (serious): <file>:<line> <what fails and when>" for what must be fixed before this is used, "Finding (minor): ..." for the rest. Without problems, write that there are none.${list}`;
}

export function readFindings(texts: string[]): FinalCheck['findings'] {
  const found = new Map<string, boolean>();
  for (const [, kind, text] of texts.join('\n').matchAll(FINDING))
    found.set(text.trim(), found.get(text.trim()) || kind.toLowerCase() === 'serious');
  return [...found].map(([text, serious]) => ({ text, serious }));
}

export type FoundScreen = { name: string; change: 'new' | 'layout' };
export const readScreens = (texts: string[]): FoundScreen[] =>
  [...texts.join('\n').matchAll(SCREEN)].map(([, change, name]) => ({
    name: name.replace(/[,`*\s]+/g, ' ').trim(),
    change: change.toLowerCase() === 'new' ? 'new' : 'layout',
  }));

// The tasks a check asks for: the failed command first, then the serious findings, at most MAX_FIXES.
export function withFixes(
  result: FinalCheck['result'],
  findings: FinalCheck['findings'],
  command = '',
): { check: FinalCheck; tasks: string[] } {
  const tasks = result === 'failed' ? [`${FIX} \`${command}\` fails`] : [];
  const kept = findings.map((f) => {
    if (!f.serious || tasks.length >= MAX_FIXES) return f;
    const task = `${FIX} ${f.text}`;
    tasks.push(task);
    return { ...f, task };
  });
  return { check: { result, findings: kept, fixes: tasks.length }, tasks };
}

export type RunEnd = Pick<ChatRun, 'proofs' | 'unanswered' | 'check' | 'startedAt'> & {
  why: string;
  uncommitted: string[];
  // The screens of a build without approval whose design nobody approved.
  unseen?: string[];
  // What Compare found and nobody accepted.
  built?: string[];
  now: number;
};

const CHECK_WORD = { passed: 'checks passed', failed: 'checks failed', none: 'not checked' };

// "15 of 17 done, 2 skipped, checks passed": the head of the recap and the push.
export function endLine(markdown: string, { why, check }: Pick<RunEnd, 'why' | 'check'>) {
  const tasks = boxes(markdown);
  const done = tasks.filter((t) => t.done).length;
  const skipped = setAside(markdown).length;
  const left = tasks.length - done - skipped;
  const parts = [
    `${done} of ${tasks.length} done`,
    skipped ? `${skipped} skipped` : '',
    left ? `${left} not done` : '',
    CHECK_WORD[check?.result ?? 'none'],
  ].filter(Boolean);
  const early = why === ALL_DONE ? '' : `${why[0].toUpperCase()}${why.slice(1)}: `;
  return early + parts.join(', ');
}

function checkLine(markdown: string, check?: FinalCheck) {
  const { command, skip } = finalCheck(markdown);
  if (!check) return skip ? 'Not checked, the spec skips it' : 'Not checked, the build ended before it';
  if (!command) return 'Not checked, the spec names no command';
  if (check.result === 'none') return `Not checked, \`${command}\` did not run to its end`;
  const led = check.fixes && !check.again ? ', before the tasks it led to' : '';
  const stale = check.stale ? ', before the screens that went back' : led;
  return `\`${command}\` ${check.result}${stale}`;
}

function took(ms: number) {
  const mins = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(mins / 60);
  return h ? `${h} h ${mins % 60} min` : `${mins} min`;
}

// Always the same parts in the same order, "None" where there is nothing. Only a build with a design adds some.
export function recapText(markdown: string, end: RunEnd) {
  const tasks = boxes(markdown);
  const ticked = new Set(tasks.filter((t) => t.done).map((t) => t.text));
  const aside = setAside(markdown);
  const open = specTasks(markdown).filter((t) => !t.done);
  const { proofs = [], unanswered = [], check, startedAt, now, uncommitted, unseen = [], built = [] } = end;
  const hashes = (p: (typeof proofs)[number]) =>
    p.commits.map((c) => `\`${c.hash}\``).join(', ') || `no commit: ${p.why ?? 'no reason given'}`;
  const parts: [string, string[]][] = [
    ['Done', proofs.filter((p) => ticked.has(p.task)).map((p) => `${short(p.task)} · ${hashes(p)}`)],
    ['Skipped', [...aside.map((t) => `${short(t.text)}: ${t.why}`), ...open.map((t) => `${short(t.text)}: not done`)]],
    ...(unseen.length ? [['Design not seen by you', unseen] satisfies [string, string[]]] : []),
    ...(built.length ? [['Left from Compare', built] satisfies [string, string[]]] : []),
    ['Not answered', unanswered.map((u) => `${u.what}${u.task ? ` (during: ${short(u.task)})` : ''}`)],
    ['Check', [checkLine(markdown, check)]],
    [
      'Open findings',
      (check?.findings ?? [])
        .filter((f) => !f.task || !ticked.has(f.task))
        .map((f) => `${f.serious ? 'Serious' : 'Minor'}: ${f.text}`),
    ],
    ['Uncommitted files', uncommitted.map((f) => `\`${f}\``)],
    ['Time', [`${took(now - startedAt)}, ${clock(startedAt)} to ${clock(now)}`]],
  ];
  const body = parts.map(
    ([title, lines]) => `**${title}**\n${(lines.length ? lines : ['None']).map((l) => `- ${l}`).join('\n')}`,
  );
  return [`**${endLine(markdown, end)}**`, ...body].join('\n\n');
}

export const recapBrief = (spec: string, markdown: string, end: RunEnd) =>
  `Build run finished. Read ${spec} and ${notesPath(spec)}, then reply with the recap below, copied word for word with every heading and line, also those that say None. Add only two things: one sentence before it that says what was built, and after it a heading **For you to decide** with what the notes leave to me, such as whether to push, or None. Uncommitted files may belong to someone else. Do not change any code.\n\n${recapText(markdown, end)}`;
