// CPU time per step of the pages in a desktop test copy at 1440x900 (scripts/desktop-test.sh, with and without
// --large): opening the page until its first frame, the 300 ms after it (what it loads), a scroll step, a letter in its
// search field, and a frame with nothing changed. With --hub (ASSISTANT_HUB in the sandbox's sandbox.env) also the minute
// in which the hub sync brings one changed row. Prints Markdown table rows in ms; `-` where the page has no field or does
// not scroll. It stops with an error when a view or a search field was not reached. Steps go by the text that shows, not by
// points. A step ends with a frame drawn by the bridge, so it works behind the lock screen too. The tool pages need the
// stub (--stub --idle), changes, explorer and editor the sandbox, the hub pages either.
// The long chat needs `--stub=URL --large`; its last column is the CPU per piece of text that streams in, 20 a second, with its frame.
//   AGENTVIEW_BRIDGE_PORT=<bridge> bun scripts/desktop-steps.ts <dir> [--hub=URL] [--stub=URL] [--times=5] tasks tasks+week wiki+review
import { dlopen, FFIType, ptr } from 'bun:ffi';
import { existsSync, readFileSync } from 'node:fs';

const [dir = '', ...rest] = process.argv.slice(2);
const hub = rest.find((v) => v.startsWith('--hub='))?.slice(6);
const stub = rest.find((v) => v.startsWith('--stub='))?.slice(7);
const times = Number(rest.find((v) => v.startsWith('--times='))?.slice(8) ?? 5);
const views = rest.filter((v) => !v.startsWith('--'));
const port = Number(process.env.AGENTVIEW_BRIDGE_PORT);
if (!existsSync(`${dir}/pids`) || !views.length || !port || !(times > 0) || port === 7778 || hub?.includes(':7790')) {
  console.error(
    'usage: AGENTVIEW_BRIDGE_PORT=<test copy, not 7778> desktop-steps.ts <dir> [--hub=URL, not 7790] [--times=5] <view>...',
  );
  process.exit(2);
}
const pid = readFileSync(`${dir}/pids`, 'utf8').trim().split('\n').at(-1) ?? '';

const call = async (route: string, body = '') => {
  const res = await fetch(`http://127.0.0.1:${port}/${route}`, {
    method: 'POST',
    body,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${route}: ${text}`);
  return text;
};
// `ps` counts in steps of 10 ms, so this asks the kernel, which counts in ticks of the Mac's clock.
const lib = dlopen('libSystem.B.dylib', {
  proc_pid_rusage: { args: [FFIType.i32, FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
  mach_timebase_info: { args: [FFIType.ptr], returns: FFIType.i32 },
}).symbols;
const base = new Uint32Array(2);
lib.mach_timebase_info(ptr(base));
const msPerTick = (base[0] ?? 1) / (base[1] ?? 1) / 1e6;
// A uuid of 16 bytes, then the user and the system time.
const usage = new BigUint64Array(12);
const cpu = () => {
  if (lib.proc_pid_rusage(Number(pid), 0, ptr(usage))) throw new Error(`no process ${pid}`);
  return Number((usage[2] ?? 0n) + (usage[3] ?? 0n)) * msPerTick;
};

// How a view opens: its page, the steps that bring the page back to its start (it reopens where it was left), the steps
// from there to the view (a text to click, `key`, `text`, `scroll` or `wait`), and what the state says once it is there.
// Then the field to search in by its placeholder, with the key that shows it, and what is typed: words its rows have, so
// that the first letters match many. `at` is a point over its list, and `table` the hub table of its rows.
type View = {
  page: string;
  reset?: string[];
  steps?: string[];
  is?: [path: string, value: unknown];
  key?: string;
  search?: string;
  text?: string;
  at?: string;
  table?: string;
  // Opens a single time in a copy, since the page has no way back from it.
  once?: boolean;
  // A chat by its id, opened from another chat and left where it is.
  chat?: string;
};
const TASKS: View = {
  page: 'tasks',
  table: 'items',
  reset: ['"List"'],
  is: ['tasks.layout', 'list'],
  key: '/',
  search: 'Search tasks (is:open, due:today, #tag, @person)',
  text: 'the price ',
};
const MEETINGS: View = {
  page: 'meetings',
  table: 'meetings',
  reset: ['"List"'],
  is: ['meetings.mode', 'List'],
  search: 'Search meetings (words, @person)',
  text: 'team stand',
};
const LIBRARY: View = { page: 'wiki', table: 'pages', reset: ['key Escape'], is: ['wiki.view.kind', 'index'] };
const SEARCH_HINT = 'Search tasks, meetings, Library and routines';
const HUB_SEARCH: View = {
  page: 'hub-search',
  table: 'items',
  // The page keeps its words.
  reset: ['key /', 'key cmd+a', 'key Backspace', 'key Escape'],
  is: ['hubSearch.query', ''],
};
const PORTFOLIO: View = {
  page: 'finance',
  reset: ['"Overview"'],
  steps: ['"Portfolio"'],
  is: ['finance.view', 'portfolio'],
};
// The rows to its sub pages are the last on Portfolio.
const PORTFOLIO_END = ['"Portfolio"', 'scroll 900 560 4000'];
const TRANSACTIONS: View = {
  ...PORTFOLIO,
  steps: [...PORTFOLIO_END, '"Transactions"'],
  is: ['finance.page', 'transactions'],
  search: 'Name or symbol',
  text: 'store logi',
};
const LONG_CHAT: View = {
  page: 'chat',
  chat: 'c5',
  is: ['chat', 'c5'],
  search: 'Ask anything · / commands · @ files · @chat: chats',
  text: 'the price ',
};
const TRAVEL: View = { page: 'travel', reset: ['key Escape'] };
const VIEWS: Record<string, View> = {
  home: { page: 'home', table: 'items' },
  chat: { ...LONG_CHAT, reset: ['key End'] },
  // 1500 of its 3000 events are loaded.
  'chat+middle': { ...LONG_CHAT, reset: ['key cmd+f', 'text Tromso', 'key Enter', 'wait', 'key Escape'] },
  tasks: TASKS,
  'tasks+week': { ...TASKS, steps: ['"Week"'], is: ['tasks.layout', 'board'] },
  meetings: MEETINGS,
  'meetings+earlier': { ...MEETINGS, steps: ['scroll 900 560 4000'], search: undefined },
  'meetings+decisions': {
    ...MEETINGS,
    steps: ['"Decisions"'],
    is: ['meetings.mode', 'Decisions'],
    search: 'Search decisions',
    text: 'the paymen',
  },
  memory: { page: 'memory', search: 'Search all memories and files', text: 'the gift c' },
  board: { page: 'board', table: 'items', reset: ['"Board"'], is: ['board.view.layout', 'board'] },
  'board+list': {
    page: 'board',
    table: 'items',
    reset: ['"Board"'],
    steps: ['"List"'],
    is: ['board.view.layout', 'list'],
  },
  wiki: { ...LIBRARY, search: 'Search pages and claims', text: 'the price ' },
  'wiki+review': { ...LIBRARY, steps: ['"Review"'], is: ['wiki.view.kind', 'review'] },
  jobs: { page: 'jobs', table: 'jobs' },
  'hub-search': { ...HUB_SEARCH, search: SEARCH_HINT, text: 'the price ' },
  'hub-search+hits': { ...HUB_SEARCH, steps: [`"${SEARCH_HINT}"`, 'text the'], is: ['hubSearch.query', 'the'] },
  finance: { page: 'finance', reset: ['"Overview"'], is: ['finance.view', 'overview'] },
  'finance+markets': { ...PORTFOLIO, steps: ['"Markets"'], is: ['finance.view', 'markets'] },
  'finance+watchlist': {
    ...PORTFOLIO,
    steps: ['"Watchlist"'],
    is: ['finance.view', 'watchlist'],
    search: 'Symbol or company',
    text: 'store logi',
  },
  'finance+portfolio': PORTFOLIO,
  'finance+transactions': TRANSACTIONS,
  // Its opening is the press of Show all.
  'finance+all': {
    ...TRANSACTIONS,
    steps: [...(TRANSACTIONS.steps ?? []), 'scroll 900 560 90000', '"Show all"'],
    search: undefined,
  },
  'finance+dividends': {
    ...PORTFOLIO,
    steps: [...PORTFOLIO_END, '"Dividends and fees"'],
    is: ['finance.page', 'dividends'],
  },
  travel: TRAVEL,
  'travel+trip': { ...TRAVEL, steps: ['"Long trip"'] },
  'travel+old': { ...TRAVEL, steps: ['"Archived"'] },
  usage: { page: 'usage' },
  'usage+tokens': { page: 'usage', steps: ['"Tokens per day"'] },
  mcp: { page: 'mcp', reset: ['key Escape'], search: 'Search', text: 'server sto' },
  'mcp+tools': { page: 'mcp', reset: ['key Escape'], steps: ['"server-0-store"'] },
  sketches: { page: 'sketches', search: 'Search sketches', text: 'store logi' },
  'sketches+all': { page: 'sketches', steps: ['scroll 900 560 90000', '"Show all"'], once: true },
  pulls: { page: 'github', at: '200 560' },
  'pulls+pull': { page: 'github', at: '200 560', steps: ['"cache stock parser export"'] },
  changes: { page: 'changes', at: '200 560' },
  'changes+diff': { page: 'changes', at: '200 560', steps: ['scroll 200 560 1000000', '"big.ts"'] },
  explorer: { page: 'files', at: '200 560' },
  // The folder starts open: one click closes it, the next opens it.
  'explorer+many': {
    page: 'files',
    at: '200 560',
    steps: ['"many"', '"many"'],
    is: ['explorerRows.1', 'many/file-0000.ts'],
  },
  'editor+big': {
    page: 'files',
    at: '600 560',
    steps: ['key cmd+p', 'text big.ts', 'wait', 'key Enter', 'wait'],
    is: ['editor.openFiles.0', 'src/big.ts'],
  },
};
let at = '900 560';
const frame = () => call('hover', at);
async function act(step: string) {
  const [kind = '', ...args] = step.split(' ');
  if (step === 'wait') await Bun.sleep(1000);
  else if (kind === 'key') await call('keys', args.join(' '));
  else if (kind === 'text') await call('keys', step);
  else if (kind === 'scroll') await call('scroll', args.join(' '));
  else await call('click', step);
  await frame();
}

// The bridge names every text that shows when it cannot find one.
const NOWHERE = '"no such text"';
const shown = (label = NOWHERE) =>
  call('hover', label).then(
    () => undefined,
    (e: Error) => e.message,
  );

async function reached(view: string, { page, is }: View) {
  const state = JSON.parse(await call('state'));
  if (state.page !== page) throw new Error(`${view}: opened ${state.page}, not ${page}`);
  if (!is) return;
  const got = is[0].split('.').reduce((v, key) => v?.[key], state);
  if (got !== is[1]) throw new Error(`${view}: ${is[0]} is ${JSON.stringify(got)}, not ${JSON.stringify(is[1])}`);
}

// Opens the view from another page and gives the CPU until its first frame and in the 300 ms after it.
async function open(view: string, v: View) {
  at = v.at ?? '900 560';
  await call('open', v.chat ?? v.page);
  await frame();
  if (v.chat) await Bun.sleep(300);
  for (const step of [...(v.reset ?? []), ...(v.chat ? [] : [`scroll ${at} -1000000`])]) await act(step);
  await call('open', v.chat ? 'c2' : 'summary');
  await frame();
  await Bun.sleep(300);
  const steps = [...(v.steps ?? [])];
  const last = steps.pop();
  if (last) {
    await call('open', v.page);
    await frame();
    await Bun.sleep(300);
    for (const step of steps) await act(step);
  }
  const from = cpu();
  if (last) await act(last);
  else {
    await call('open', v.chat ?? v.page);
    await frame();
  }
  const drawn = cpu();
  await Bun.sleep(300);
  const rest = cpu() - drawn;
  await reached(view, v);
  return [drawn - from, rest] as const;
}

async function steps(n: number, step: (i: number) => Promise<unknown>) {
  const from = cpu();
  for (let i = 0; i < n; i++) await step(i);
  return (cpu() - from) / n;
}

type Change = { table: string; profile: string; id: string; deleted: boolean; fields: Record<string, unknown> };
const post = async (since: number, changes: unknown[]) => {
  const res = await fetch(`${hub}/sync`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ since, changes }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`hub sync: ${res.status} ${await res.text()}`);
  return (await res.json()) as { version: number; hasMore: boolean; changes: Change[]; rejected: unknown[] };
};

async function rowOf(page: string, table: string) {
  const fits = ({ deleted, table: t, fields: f }: Change) =>
    !deleted && t === table && (page !== 'tasks' || (f.status === 'open' && !f.board)) && (page !== 'board' || f.board);
  for (let since = 0; ; ) {
    const got = await post(since, []);
    const row = got.changes.find(fits);
    if (row || !got.hasMore) return row;
    since = got.version;
  }
}

// Changes one row on the hub as another device would, and counts the CPU until the next minute's sync has drawn it.
async function sync(page: string, table: string) {
  const row = await rowOf(page, table);
  if (!row) return 'no row';
  const now = Date.now();
  const name = table === 'jobs' ? 'name' : 'title';
  await frame();
  const from = cpu();
  const { profile, id } = row;
  const fields = { [name]: `Changed ${now}` };
  const { rejected } = await post(0, [{ table, profile, id, updated_at: now, fields, field_times: { [name]: now } }]);
  if (rejected?.length) throw new Error(`the hub refused the change: ${JSON.stringify(rejected)}`);
  await Bun.sleep(62_000);
  await frame();
  return (cpu() - from).toFixed(0);
}

const mean = (all: number[]) => (all.reduce((a, b) => a + b, 0) / all.length).toFixed(1);

// CPU per piece of text that comes in at the chat's end, with the frame that shows it.
async function streamed() {
  const script = (body: string) =>
    fetch(`${stub}/stub/chat`, { method: 'POST', body, signal: AbortSignal.timeout(5000) });
  await script('streaming 1');
  await Bun.sleep(1000);
  // A hidden window draws only when the bridge asks for it.
  const ms = await steps(60, () => Promise.all([frame(), Bun.sleep(50)]));
  await script('idle');
  return ms.toFixed(1);
}

async function scrolled(by: number) {
  const before = await shown();
  const ms = await steps(10, () => call('scroll', `${at} ${by}`));
  const moved = (await shown()) !== before;
  await steps(10, () => call('scroll', `${at} ${-by}`));
  return moved ? ms.toFixed(1) : '-';
}

async function letters(view: string, { key, search, text = '' }: View) {
  if (!search) return '-';
  if (key) await call('keys', key);
  await frame();
  await call('click', `"${search}"`);
  await frame();
  const ms = await steps(text.length, async (i) => {
    await call('keys', text[i] === ' ' ? 'Space' : `text ${text[i]}`);
    await frame();
  });
  // The placeholder goes when the letters came into its field.
  if ((await shown())?.includes(` ${search} `)) throw new Error(`${view}: the letters did not reach "${search}"`);
  await call('keys', 'cmd+a\nBackspace\nEscape');
  await frame();
  return ms.toFixed(1);
}

console.log(
  '| View | Open | 300 ms after | Scroll step | Letter | Frame | Sync | Streamed |\n| --- | --- | --- | --- | --- | --- | --- | --- |',
);
if (views.some((view) => view.startsWith('finance')) && !JSON.parse(await call('state')).finance.mine)
  // A new copy hides the amounts, and with them most of the page.
  await call('open', 'finance').then(() => act('"Show amounts"'));
for (const view of views) {
  const v = VIEWS[view];
  if (!v) throw new Error(`unknown view ${view}, use ${Object.keys(VIEWS).join(' ')}`);
  const opened = [];
  for (let i = 0; i < (v.once ? 1 : times); i++) opened.push(await open(view, v));
  const still = await steps(10, frame);
  const scroll = await scrolled(v.chat ? -300 : 300);
  const letter = await letters(view, v);
  const synced = hub && v.table ? await sync(v.page, v.table) : '-';
  const cells = [view, mean(opened.map((o) => o[0])), mean(opened.map((o) => o[1])), scroll, letter];
  console.log(`| ${[...cells, still.toFixed(1), synced, v.chat && stub ? await streamed() : '-'].join(' | ')} |`);
}
