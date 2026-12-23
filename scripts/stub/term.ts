// The stub's terminals: `/api/terms` lists, makes and closes them, and the socket `/ws?term=<id>` takes the frames of
// attachTerminal in server/src/workspace/terminal.ts. The shell is made up: it answers the commands below and starts
// no process.
import type { ServerWebSocket } from 'bun';
import { OutputBuffer } from '../../server/src/workspace/outputBuffer';

export type TermSocket = { term: string };
type Socket = ServerWebSocket<TermSocket>;
type Term = {
  id: string;
  chat: string;
  name: string;
  out: OutputBuffer;
  socks: Set<Socket>;
  line: string;
  past: string[];
  at: number;
  job: ReturnType<typeof setInterval> | null;
};

const GONE = 4404;
const PROMPT = '\x1b[1;34m~/shop\x1b[0m \x1b[32mmain\x1b[0m % ';
const terms = new Map<string, Term>();
let seq = 0;

const colour = (n: number, text: string) => `\x1b[${n}m${text}\x1b[0m`;
const testLine = (i: number) => {
  const file = `src/orders/order-${100 + i}.test.ts`;
  if (i === 24)
    return [
      `${colour(31, '✗')} ${file} > adds the delivery fee ${colour(90, '[4ms]')}`,
      `  ${colour(91, 'error')}: expected ${colour(32, '249')}, received ${colour(31, '199')}`,
      `      at ${colour(36, `${file}:18:24`)}`,
    ];
  if (i % 30 === 29) return [`${colour(33, '»')} ${file} > prints a receipt ${colour(93, '(skipped)')}`];
  return [`${colour(32, '✓')} ${file} > keeps the total ${colour(90, `[${(i % 9) + 1}ms]`)}`];
};
const TESTS = [
  `${colour(1, 'bun test')} ${colour(90, 'v1.3.0')}`,
  ...Array.from({ length: 120 }, (_, i) => testLine(i)).flat(),
  '',
  colour(92, ' 115 pass'),
  colour(93, ' 4 skip'),
  colour(91, ' 1 fail'),
  'Ran 120 tests across 120 files. [6.20s]',
];
const swatch = (from: number) =>
  Array.from({ length: 8 }, (_, i) => colour(from + i, `colour${from + i}`.padEnd(10))).join('');

// What a command prints at once.
const PRINTS: Record<string, () => string[]> = {
  help: () => ['ls, colours, bun test, bun run lines, bun run long, bun run watch, clear, exit'],
  ls: () => [`${colour(34, 'src')}  package.json  README.md`],
  colours: () => [
    swatch(30),
    swatch(90),
    `${colour(41, ' FAIL ')} ${colour(42, ' PASS ')} ${colour(43, ' SKIP ')} ${colour(7, ' inverse ')} ${colour(2, 'dim')}`,
  ],
  'bun run lines': () => Array.from({ length: 2000 }, (_, i) => `line ${i + 1} of 2000`),
  'bun run long': () => [`start ${'a very long line without a break in it, '.repeat(40)}end`],
};
// What a command prints one piece at a time, by its number; null ends it.
const RUNS: Record<string, { every: number; piece: (i: number) => string | null }> = {
  'bun test': { every: 50, piece: (i) => TESTS[i] ?? null },
  'bun run watch': { every: 200, piece: (i) => `${colour(36, 'watch')} change ${i + 1}, built in ${(i % 7) + 3} ms` },
};

const print = (t: Term, text: string) => t.out.push(text);

function stopJob(t: Term) {
  if (t.job) clearInterval(t.job);
  t.job = null;
}

function run(t: Term, cmd: string) {
  if (cmd === 'exit') return end(t.id);
  const long = RUNS[cmd];
  if (long) {
    let i = 0;
    t.job = setInterval(() => {
      const piece = long.piece(i++);
      if (piece !== null) return print(t, `${piece}\r\n`);
      stopJob(t);
      print(t, PROMPT);
    }, long.every);
    return;
  }
  if (cmd === 'clear') return print(t, `\x1b[H\x1b[2J${PROMPT}`);
  const lines = PRINTS[cmd]?.() ?? (cmd ? [`zsh: command not found: ${cmd.split(' ')[0]}`] : []);
  print(t, [...lines, PROMPT].join('\r\n'));
}

function setLine(t: Term, text: string) {
  t.line = text;
  print(t, `\r\x1b[J${PROMPT}${text}`);
}

function older(t: Term, by: number) {
  t.at = Math.min(t.past.length, Math.max(0, t.at + by));
  setLine(t, t.past[t.at] ?? '');
}

const KEYS: Record<string, (t: Term) => void> = {
  '\r': (t) => {
    const cmd = t.line.trim();
    t.line = '';
    if (cmd) t.past.push(cmd);
    t.at = t.past.length;
    print(t, '\r\n');
    run(t, cmd);
  },
  '\x7f': (t) => {
    if (t.line) setLine(t, [...t.line].slice(0, -1).join(''));
  },
  '\x03': (t) => {
    t.line = '';
    print(t, `^C\r\n${PROMPT}`);
  },
  '\x0c': (t) => print(t, `\x1b[H\x1b[2J${PROMPT}${t.line}`),
  '\x15': (t) => setLine(t, ''),
  '\x1b[A': (t) => older(t, -1),
  '\x1b[B': (t) => older(t, 1),
};

// Keys and pasted text. While a command runs only ctrl+c does something.
function typed(t: Term, text: string) {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the escape codes of the arrow keys
  for (const key of text.match(/\x1b\[[0-9;]*[A-Za-z~]|[\s\S]/gu) ?? []) {
    if (t.job && key !== '\x03') continue;
    stopJob(t);
    const act = KEYS[key];
    if (act) act(t);
    else if (key >= ' ') {
      t.line += key;
      print(t, key);
    }
  }
}

const listed = (chat: string) =>
  [...terms.values()].filter((t) => t.chat === chat).map(({ id, name }) => ({ id, name }));

function create(chat: string) {
  const used = new Set(listed(chat).map((t) => t.name));
  let n = 1;
  while (used.has(n === 1 ? 'zsh' : `zsh ${n}`)) n++;
  const id = String(++seq);
  const name = n === 1 ? 'zsh' : `zsh ${n}`;
  const socks = new Set<Socket>();
  const out = new OutputBuffer(200_000, 10, (d) => {
    for (const ws of socks) ws.send(d);
  });
  const t: Term = { id, chat, name, out, socks, line: '', past: [], at: 0, job: null };
  terms.set(id, t);
  print(t, PROMPT);
  return { id, name };
}

// The shell ended or was closed, as when the server's own process exits.
function end(id: string) {
  const t = terms.get(id);
  if (!t) return;
  stopJob(t);
  t.out.dispose();
  terms.delete(id);
  for (const ws of t.socks) ws.close(GONE);
}

export function termsReply(method: string, u: URL) {
  const chat = u.searchParams.get('chat') ?? '';
  if (method === 'POST') return create(chat);
  if (method !== 'DELETE') return listed(chat);
  end(u.searchParams.get('id') ?? '');
  return { ok: true };
}

// `gone` ends the session of ?id, or the newest one.
export function scriptTerm(body: string, u: URL) {
  const id = u.searchParams.get('id') ?? [...terms.keys()].at(-1);
  if (body.trim() !== 'gone' || !id || !terms.has(id)) return null;
  end(id);
  return { id };
}

export const termSocket = {
  open(ws: Socket) {
    const t = terms.get(ws.data.term);
    if (!t) return ws.close(GONE);
    const snap = t.out.snapshot();
    if (snap) ws.send(snap);
    t.socks.add(ws);
  },
  message(ws: Socket, raw: string | Buffer) {
    const t = terms.get(ws.data.term);
    if (!t) return;
    const m = JSON.parse(String(raw)) as { t: string; d?: string };
    if (m.t === 'i' && m.d) typed(t, m.d);
    if (m.t === 'c') t.out.clearLine();
  },
  close(ws: Socket) {
    terms.get(ws.data.term)?.socks.delete(ws);
  },
};
