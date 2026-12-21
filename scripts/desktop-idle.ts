// Idle cost per page of a desktop test copy (scripts/desktop-test.sh): opens each page, waits 10 s without input, then
// counts frames and CPU for 30 s. Prints Markdown table rows; "active" says whether the window had the focus before and
// after, and a locked screen is reported, since macOS draws no windows then. The window is raised for each page only when
// nobody has used the Mac for a minute.
//   AGENTVIEW_BRIDGE_PORT=<bridge> bun scripts/desktop-idle.ts <dir> home tasks usage
import { existsSync, readFileSync } from 'node:fs';

const [dir = '', ...pages] = process.argv.slice(2);
const port = Number(process.env.AGENTVIEW_BRIDGE_PORT);
if (!existsSync(`${dir}/pids`) || !pages.length || !port || port === 7778) {
  console.error('usage: AGENTVIEW_BRIDGE_PORT=<test copy, not 7778> desktop-idle.ts <dir> <page>...');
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
const state = async () => JSON.parse(await call('state')) as { page: string; window: { active: boolean } };

// CPU seconds used so far, from ps's [[dd-]hh:]mm:ss.cc.
const cpu = () => {
  const time = Bun.spawnSync(['ps', '-o', 'time=', '-p', pid]).stdout.toString().trim();
  if (!time) throw new Error(`no process ${pid}`);
  return time.split(/[-:]/).reduce((sum, part) => sum * 60 + Number(part), 0);
};

const locked = () =>
  /"CGSSessionScreenIsLocked"\s*=\s*Yes/.test(
    Bun.spawnSync(['ioreg', '-n', 'Root', '-d', '1', '-w', '0']).stdout.toString(),
  );

async function raiseWhenUnused() {
  const hid = Bun.spawnSync(['ioreg', '-c', 'IOHIDSystem', '-r', '-d', '1']).stdout.toString();
  if (Number(/"HIDIdleTime" = (\d+)/.exec(hid)?.[1] ?? 0) < 60e9) return;
  const socket = await Bun.connect({ unix: `${dir}/data/gpui.sock`, socket: { data: () => undefined } });
  socket.end('raise\n');
}

// The command palette finds a page by its title; the pages not listed here are found by their name.
const TITLES: Record<string, string> = {
  wiki: 'Library',
  jobs: 'Routines',
  'hub-search': 'Search hub',
  summary: 'Slack summary',
  changes: 'Source Control',
  github: 'Pull requests',
};
console.log('| Page | Frames in 30 s | CPU % | Active |\n| --- | --- | --- | --- |');
for (const page of pages) {
  await raiseWhenUnused();
  await call('keys', `cmd+shift+p\ntext : ${TITLES[page] ?? page}`);
  await Bun.sleep(500);
  await call('keys', 'Enter');
  await Bun.sleep(10_000);
  const before = await state();
  if (before.page !== page) {
    console.log(`| ${page} | opened ${before.page} instead | | |`);
    continue;
  }
  await call('frames');
  const [t0, c0] = [performance.now(), cpu()];
  let frames = 0;
  // The app keeps the last 600 frame times, so they are read every 5 s.
  for (let i = 0; i < 6; i++) {
    await Bun.sleep(5000);
    frames += (JSON.parse(await call('frames')) as { frames: number }).frames;
  }
  const pct = ((cpu() - c0) / (performance.now() - t0)) * 100_000;
  const active = before.window.active && (await state()).window.active;
  const shown = locked() ? 'not drawn, screen locked' : frames;
  console.log(`| ${page} | ${shown} | ${pct.toFixed(2)} | ${active ? 'yes' : 'no'} |`);
}
