// CPU time per step of the pages in a desktop test copy at 1440x900 (scripts/desktop-test.sh, with and without
// --large): opening the page, a scroll step, a letter in its search field, a press of its Show more, and a frame with
// nothing changed. With --hub (ASSISTANT_HUB in the sandbox's sandbox.env) also the minute in which the hub sync brings
// one changed row. Prints Markdown table rows in ms. A step ends with a frame drawn by the bridge, so it works behind
// the lock screen too. Finance, travel, usage, mcp, sketches and pulls need the stub (--stub --idle), the rest the sandbox.
//   AGENTVIEW_BRIDGE_PORT=<bridge> bun scripts/desktop-steps.ts <dir> [--hub=URL] tasks meetings+earlier wiki+review
import { existsSync, readFileSync } from 'node:fs';

const [dir = '', ...rest] = process.argv.slice(2);
const hub = rest.find((v) => v.startsWith('--hub='))?.slice(6);
const views = rest.filter((v) => !v.startsWith('--'));
const port = Number(process.env.AGENTVIEW_BRIDGE_PORT);
if (!existsSync(`${dir}/pids`) || !views.length || !port || port === 7778 || hub?.includes(':7790')) {
  console.error(
    'usage: AGENTVIEW_BRIDGE_PORT=<test copy, not 7778> desktop-steps.ts <dir> [--hub=URL, not 7790] <view>...',
  );
  process.exit(2);
}
const pid = readFileSync(`${dir}/pids`, 'utf8').trim().split('\n').at(-1) ?? '';

type State = { page: string; finance: { mine: boolean } };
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
const cpu = () => {
  const time = Bun.spawnSync(['ps', '-o', 'time=', '-p', pid]).stdout.toString().trim();
  if (!time) throw new Error(`no process ${pid}`);
  return time.split(/[-:]/).reduce((sum, part) => sum * 60 + Number(part), 0) * 1000;
};

// How each page opens (its palette name, or a click on the activity bar for a sidebar view), the hub table its rows come
// from, how its search field gets the focus (on the page itself, or in
// the long view `searchIn`), the steps that open its long views (a click, `key`, `text` or `scroll`),
// where its list scrolls and where Show more is at the list's end.
type Page = {
  name?: string;
  side?: string;
  table?: string;
  search?: string;
  searchIn?: string;
  at?: string;
  parts?: Record<string, string[]>;
  more?: Record<string, string>;
};
// The rows to its sub pages are the last on Portfolio.
const PORTFOLIO_END = ['"Portfolio"', 'scroll 900 560 4000'];
const PAGES: Record<string, Page> = {
  tasks: { name: 'tasks', table: 'items', search: '/' },
  // Earlier is the last row of its list.
  meetings: {
    name: 'meetings',
    table: 'meetings',
    search: '/',
    parts: { earlier: [...Array(4).fill('scroll 900 560 4000'), '1227 740'] },
  },
  memory: { name: 'Memory', search: '880 150' },
  board: { name: 'board', table: 'items', parts: { list: ['467 153'] } },
  wiki: { name: 'Library', table: 'pages', search: '880 156', parts: { review: ['1194 232'] } },
  jobs: { name: 'Routines', table: 'jobs' },
  'hub-search': { name: 'Search hub', table: 'items', search: '880 168' },
  finance: {
    name: 'Finance',
    search: '660 293',
    searchIn: 'transactions',
    parts: {
      watchlist: ['"Watchlist"'],
      portfolio: ['"Portfolio"'],
      transactions: PORTFOLIO_END.concat('"Transactions"'),
      dividends: PORTFOLIO_END.concat('"Dividends and fees"'),
    },
    more: { transactions: '893 818' },
  },
  travel: {
    name: 'Travel',
    parts: { list: ['key Escape'], trip: ['key Escape', '880 541'], old: ['key Escape', '584 652'] },
  },
  usage: { name: 'Usage', parts: { tokens: ['880 663'] } },
  mcp: { name: 'MCP', search: '1190 64', parts: { tools: ['900 150'] } },
  sketches: { name: 'Sketches', search: '890 172', parts: { all: ['640 541'] } },
  pulls: { side: '23 260', at: '200 560', parts: { pull: ['320 130'] } },
  changes: { side: '23 212', at: '200 560', parts: { diff: ['scroll 200 560 1000000', '120 858'] } },
  explorer: { side: '23 164', at: '200 560', search: '160 187', parts: { many: ['115 237'] } },
  editor: { side: '23 164', at: '600 560', parts: { big: ['key cmd+p', 'text big.ts', 'wait', 'key Enter', 'wait'] } },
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

console.log(
  '| View | Open | Scroll step | Letter | More | Frame | Sync |\n| --- | --- | --- | --- | --- | --- | --- |',
);
for (const view of views) {
  const [page = '', part = ''] = view.split('+');
  const p = PAGES[page];
  const opening = part ? p?.parts?.[part] : [];
  if (!p || !opening) throw new Error(`unknown view ${view}`);
  const open = async ({ name, side }: Page) => {
    if (name) {
      await call('keys', `cmd+shift+p\ntext ${name}`);
      await Bun.sleep(400);
      await frame();
    }
    return steps(1, async () => {
      await (name ? call('keys', 'Enter') : call('click', side ?? ''));
      await frame();
      await Bun.sleep(300);
    });
  };
  at = '900 560';
  await open({ name: 'Slack summary' });
  at = p.at ?? at;
  let opened = await open(p);
  const state = JSON.parse(await call('state')) as State;
  if (p.name && state.page !== page) throw new Error(`opened ${state.page}, not ${page}`);
  if (page === 'finance' && !state.finance.mine) await call('click', '1201 98');
  if (opening.length) {
    for (const step of opening.slice(0, -1)) await act(step);
    opened = await steps(1, async () => {
      await act(opening.at(-1) ?? '');
      await Bun.sleep(300);
    });
  }
  const still = await steps(10, frame);
  const scroll = await steps(10, () => call('scroll', `${at} 300`));
  await steps(10, () => call('scroll', `${at} -300`));
  let letter = '-';
  if (p.search && part === (p.searchIn ?? '')) {
    await (p.search === '/' ? call('keys', '/') : call('click', p.search));
    await frame();
    const text = 'server res';
    const ms = await steps(text.length, async (i) => {
      await call('keys', text[i] === ' ' ? 'Space' : `text ${text[i]}`);
      await frame();
    });
    letter = ms.toFixed(1);
    await call('keys', 'cmd+a\nBackspace\nEscape');
    await frame();
  }
  let more = '-';
  const button = p.more?.[part];
  if (button) {
    const down = () => call('scroll', `${at} 90000`);
    await down();
    const ms = await steps(5, async () => {
      await act(button);
      await down();
    });
    more = ms.toFixed(1);
  }
  const synced = hub && p.table ? await sync(page, p.table) : '-';
  const cells = [view, opened.toFixed(0), scroll.toFixed(1), letter, more, still.toFixed(1), synced];
  console.log(`| ${cells.join(' | ')} |`);
}
