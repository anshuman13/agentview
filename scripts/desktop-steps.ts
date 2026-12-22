// CPU time per step of the hub pages in a desktop test copy at 1440x900 (scripts/desktop-test.sh, with and without
// --large): opening the page, a scroll step, a letter in its search field, and a frame with nothing changed. With --hub
// (ASSISTANT_HUB in the sandbox's sandbox.env) also the minute in which the hub sync brings one changed row. Prints
// Markdown table rows in ms. A step ends with a frame drawn by the bridge, so it works behind the lock screen too.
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

type State = { page: string; hub: { rows: Record<string, number> } };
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

// The palette name of each page, the table its rows come from, how its search field gets the focus, and the clicks that
// open its long views.
const PAGES: Record<string, { name: string; table: string; search?: string; clicks?: Record<string, string> }> = {
  tasks: { name: 'tasks', table: 'items', search: '/' },
  meetings: { name: 'meetings', table: 'meetings', search: '/', clicks: { earlier: '1227 740' } },
  board: { name: 'board', table: 'items', clicks: { list: '467 153' } },
  wiki: { name: 'Library', table: 'pages', search: '880 156', clicks: { review: '1194 232', memory: '780 318' } },
  jobs: { name: 'Routines', table: 'jobs' },
  'hub-search': { name: 'Search hub', table: 'items', search: '880 168' },
};
const [X, Y] = [900, 560];
const frame = () => call('hover', `${X} ${Y}`);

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

console.log('| View | Open | Scroll step | Letter | Frame | Sync |\n| --- | --- | --- | --- | --- | --- |');
for (const view of views) {
  const [page = '', part] = view.split('+');
  const p = PAGES[page];
  if (!p) throw new Error(`unknown page ${page}`);
  const open = async (name: string) => {
    await call('keys', `cmd+shift+p\ntext : ${name}`);
    await Bun.sleep(400);
    await frame();
    return steps(1, async () => {
      await call('keys', 'Enter');
      await frame();
      await Bun.sleep(300);
    });
  };
  await open('Slack summary');
  let opened = await open(p.name);
  const at = part && p.clicks?.[part];
  if (part && !at) throw new Error(`unknown view ${view}`);
  if (at) {
    // Earlier is the last row of its list.
    if (part === 'earlier') await steps(4, () => call('scroll', `${X} ${Y} 4000`));
    opened = await steps(1, async () => {
      await call('click', at);
      await frame();
      await Bun.sleep(300);
    });
  }
  const got = (JSON.parse(await call('state')) as State).page;
  if (got !== page) throw new Error(`opened ${got}, not ${page}`);
  const still = await steps(10, frame);
  const scroll = await steps(10, () => call('scroll', `${X} ${Y} 300`));
  await steps(10, () => call('scroll', `${X} ${Y} -300`));
  let letter = '-';
  if (p.search && !part) {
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
  const synced = hub ? await sync(page, p.table) : '-';
  console.log(
    `| ${view} | ${opened.toFixed(0)} | ${scroll.toFixed(1)} | ${letter} | ${still.toFixed(1)} | ${synced} |`,
  );
}
