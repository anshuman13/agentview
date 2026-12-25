// What a step answered: as Drive prints it, and without what differs on every run, as Retest compares it.
import { CLOCK } from './changes';
import type { App } from './steps';
import type { Write } from './stub';

export type Result = {
  step: string;
  seconds: number;
  said: string;
  changes: string[];
  writes: Write[];
  // The layout mistakes that are new since the step before, in a saved run only.
  layout?: string[];
  // What the screen still waited for.
  unrest?: string;
  // Why the app's steps end here.
  problem?: string;
};

const LONGEST_BODY = 600;
const cut = (body: string) => (body.length > LONGEST_BODY ? `${body.slice(0, LONGEST_BODY)}…` : body);

const sentLine = ({ method, path, refused }: Write, body: string) =>
  `sent ${method} ${path}${refused ? ` (refused with ${refused})` : ''} ${body}`.trim();

const layoutLines = (r: Result) => (r.layout ?? []).map((line) => `layout: ${line}`);

export function told(app: App, n: number, r: Result): string {
  const lines = [
    r.said,
    ...(r.problem ? [`stopped: ${r.problem}`] : []),
    ...(r.unrest ? [`not at rest: ${r.unrest}`] : []),
    ...(r.problem || r.changes.length ? r.changes : ['no text changed']),
    ...layoutLines(r),
    ...r.writes.map((w) => sentLine(w, cut(w.body))),
  ];
  const inside = lines.filter(Boolean).flatMap((line) => line.split('\n'));
  return [`${app} ${n}: ${r.step} (${r.seconds.toFixed(1)} s)`, ...inside.map((line) => `  ${line}`)].join('\n');
}

const ID = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{8}\b/gi;
// The number of a process or a thread in a crash.
const PROCESS = /(?<=PID: |thread '[^']*' \()\d+/g;
// A date with a time, or milliseconds since 1970, also at the end of an id.
const MOMENT = /\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?|(?<!\d)1\d{12}(?!\d)/g;
const AGO = /<time> ago\b|\bjust now\b|(?<=["·] ?)now(?="| ·)/g;
// Where a click landed or a mistake is. As in Drive's answer, a text that only moved is the same.
const PLACED = /^(?:clicked|held|scrolled|swiped|layout:) /;
const PLACE = / (?:at )?-?\d[\d.]*(?: -?\d[\d.]*)+/;
// The place of the other text in an overlap.
const OTHER_PLACE = /(?<=^layout: overlap .*" with)(?: -?\d+){4}(?= ")/;

export function steady(line: string): string {
  const said = PLACED.test(line) ? line.replace(PLACE, '').replace(OTHER_PLACE, '') : line;
  return said
    .replace(ID, '<id>')
    .replace(PROCESS, '<id>')
    .replace(MOMENT, '<time>')
    .replace(CLOCK, (time) => `<time>${/\s$/.test(time) ? ' ' : ''}`)
    .replace(AGO, '<time>');
}

// `all` without one of each in `others`, equal when their keys are.
function without(all: string[], others: string[], key = (line: string) => line): string[] {
  const left = others.map(key);
  return all.filter((line) => {
    const i = left.indexOf(key(line));
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
}

// The mistakes in `now` that `before` did not have, wherever they are.
export const newMistakes = (before: string[], now: string[]) =>
  without(now, before, (line) => steady(`layout: ${line}`));

// Without a clock that ran on, which one run may show and the next not.
function steadyChanges(changes: string[]): string[] {
  const lines = changes.map(steady).filter((line) => !/^~ (.*) -> \1$/s.test(line));
  const of = (sign: string) => lines.filter((l) => l.startsWith(`${sign} `)).map((l) => l.slice(2));
  const [gone, come] = [of('-'), of('+')];
  return [
    ...lines.filter((line) => !/^[-+] /.test(line)),
    ...without(gone, come).map((said) => `- ${said}`),
    ...without(come, gone).map((said) => `+ ${said}`),
  ];
}

// One line for each thing a step answered. Of a crash the message is enough: its stack moves with every edit.
export function answerOf(r: Result): string[] {
  const problem = r.problem?.split('\n').slice(0, 3).join(' ');
  const lines = [
    r.said,
    ...(problem ? [`stopped: ${problem}`] : []),
    ...(r.unrest ? [`not at rest: ${r.unrest}`] : []),
    ...layoutLines(r),
    ...r.writes.map((w) => sentLine(w, w.body)),
  ];
  return [...lines.filter(Boolean).map(steady), ...steadyChanges(r.changes)].map((line) => line.replaceAll('\n', ' '));
}

// The steps of an app that answer differently now. Both lists begin with the screen before the first step.
export function differences(app: App, steps: string[], was: string[][], now: string[][]): string[] {
  return ['the start', ...steps].flatMap((step, i) => {
    const [old, next] = [was[i] ?? ['not reached'], now[i] ?? ['not reached']];
    const [gone, come] = [without(old, next), without(next, old)];
    if (!gone.length && !come.length) return [];
    const name = i ? `${app} ${i}: ${step}` : `${app}: ${step}`;
    return [`${name}, answers differently`, ...gone.map((l) => `  was: ${l}`), ...come.map((l) => `  now: ${l}`)];
  });
}
