// Reads the steps of a Drive call, in one set of words for both apps, and puts them in the words of each app's bridge.
import { words } from '../desktopBridge';
import { WINDOW } from './mac';
import { Usage } from './usage';

export type App = 'mac' | 'phone';
export type Act =
  | { kind: 'bridge'; word: string; body: string }
  | { kind: 'state'; state: string }
  | { kind: 'lose' | 'restore' | 'restart' };
// `text` is the step as it was written.
export type Step = { text: string; act: Act };

export const STEPS = `  click <text, icon name or x y> [right] [double]   (right and double on the Mac)
  hold <text or x y>                 a long press, on the phone
  type <text>                        into the field with the focus
  key <key>...                       Enter, Backspace, Escape; on the Mac also cmd+k
  scroll <dy> | <x> <y> <dy> [dx]    down when dy is positive
  swipe left|right|up|down [text]    on the Mac: swipe back|forward
  back                               the Back button
  state <stub state>                 as in launch: state build working
  lose | restore                     this app's connection to the stub
  restart                            ends the app and starts it again with its data`;

const isNumber = (s: string | undefined) => !!s && Number.isFinite(Number(s));

const bridge = (word: string, body = ''): Act => ({ kind: 'bridge', word, body });

// A point, or a text in quotes, then the flags. In quotes a text that ends in "right" keeps the word.
function target(args: string[], flags: string[]): string {
  if (!args.length) throw new Usage('needs a text or x y');
  const end = args.findLastIndex((a, i) => i === 0 || !flags.includes(a)) + 1;
  const [what, more] = [args.slice(0, end), args.slice(end)];
  const at = what.length === 2 && what.every(isNumber) ? what.join(' ') : `"${what.join(' ')}"`;
  return [at, ...more].join(' ');
}

// What is typed keeps its spaces, so it is not split into words.
const typed = (rest: string) => /^(["'])(.*)\1$/s.exec(rest)?.[2] ?? rest;

function scroll(app: App, args: string[]): string {
  if (!args.every(isNumber) || ![1, 3, 4].includes(args.length)) throw new Usage('needs dy, or x y dy [dx]');
  // The Mac's bridge has no middle of its own.
  const middle = app === 'mac' && args.length === 1 ? [WINDOW.width / 2, WINDOW.height / 2] : [];
  return [...middle, ...args].join(' ');
}

const WAYS = { mac: ['back', 'forward'], phone: ['left', 'right', 'up', 'down'] };
function swipe(app: App, rest: string): string {
  if (!WAYS[app].includes(rest.split(' ')[0])) throw new Usage(`needs ${WAYS[app].join(', ')}`);
  return rest;
}

function phoneOnly(app: App, body: string): string {
  if (app === 'mac') throw new Usage('the Mac has no long press, use click <text> right for a menu');
  return `${body} long`;
}

function needed(rest: string, what: string): string {
  if (!rest) throw new Usage(`needs ${what}`);
  return rest;
}

const ACTS: Record<string, (app: App, rest: string) => Act> = {
  click: (app, rest) => bridge('click', target(words(rest), app === 'mac' ? ['right', 'double'] : [])),
  hold: (app, rest) => bridge('click', phoneOnly(app, target(words(rest), []))),
  type: (_, rest) => bridge('keys', `text ${needed(typed(rest), 'a text')}`),
  key: (_, rest) => bridge('keys', needed(words(rest).join('\n'), 'a key')),
  scroll: (app, rest) => bridge('scroll', scroll(app, words(rest))),
  swipe: (app, rest) => bridge('swipe', swipe(app, rest)),
  back: (app) => (app === 'mac' ? bridge('click', 'back') : bridge('back')),
  state: (_, rest) => ({ kind: 'state', state: needed(rest, 'a stub state') }),
  lose: () => ({ kind: 'lose' }),
  restore: () => ({ kind: 'restore' }),
  restart: () => ({ kind: 'restart' }),
};

// A quote counts at the start of a word only, so `it's` is a plain word and `"one; two"` one text.
const STEP = /(?:(?<![^\s;])(?:"[^"]*"|'[^']*')|[^;])+/g;

// All of them before the first one runs, so a typing mistake leaves the app as it was.
export function parseSteps(app: App, line: string): Step[] {
  const texts = (line.match(STEP) ?? []).map((s) => s.trim()).filter(Boolean);
  return texts.map((text) => {
    const [, word = '', rest = ''] = /^(\S+)\s*(.*)$/s.exec(text) ?? [];
    if (!Object.hasOwn(ACTS, word)) throw new Usage(`${app}, "${text}": no step ${word}`);
    try {
      return { text, act: ACTS[word](app, rest) };
    } catch (e) {
      throw new Usage(`${app}, "${text}": ${(e as Error).message}`);
    }
  });
}
