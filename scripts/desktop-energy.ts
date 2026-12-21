// Frames, CPU and wakeups of a desktop test copy per state: opens a chat state on the stub, leaves the app alone for
// 10 s, then samples for 60 s (AGENTVIEW_SAMPLE seconds). Start the copy with scripts/desktop-test.sh --stub --idle.
//   AGENTVIEW_BRIDGE_PORT=<bridge> bun scripts/desktop-energy.ts <dir> <server> [state]...
// States: idle, hidden, minimised, inactive (both with three chats running), running, streaming, and `as-is`, which
// samples the app as it stands (a terminal opened by hand). A row says when macOS did not draw the window.
import { existsSync, readFileSync } from 'node:fs';

const [dir = '', server = '', ...asked] = process.argv.slice(2);
const port = Number(process.env.AGENTVIEW_BRIDGE_PORT);
const seconds = Number(process.env.AGENTVIEW_SAMPLE ?? 60);
const STATES: Record<string, { chat?: string; window?: string }> = {
  idle: { chat: 'idle', window: 'show' },
  running: { chat: 'running 1', window: 'show' },
  streaming: { chat: 'streaming 1', window: 'show' },
  inactive: { chat: 'running 3', window: 'show' },
  hidden: { chat: 'running 3', window: 'hide' },
  minimised: { chat: 'running 3', window: 'minimise' },
  'as-is': {},
};
const names = asked.length ? asked : Object.keys(STATES).filter((s) => s !== 'as-is');
if (
  !existsSync(`${dir}/pids`) ||
  !port ||
  port === 7778 ||
  /:(7777|7790)\b/.test(server) ||
  names.some((n) => !STATES[n])
) {
  console.error(
    `usage: AGENTVIEW_BRIDGE_PORT=<test copy, not 7778> desktop-energy.ts <dir> <server> [${Object.keys(STATES).join('|')}]...`,
  );
  process.exit(2);
}
const pid = readFileSync(`${dir}/pids`, 'utf8').trim().split('\n').at(-1) ?? '';

const post = async (url: string, body = '') => {
  const res = await fetch(url, {
    method: 'POST',
    body,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${url}: ${text}`);
  return text;
};
const bridge = (route: string, body = '') => post(`http://127.0.0.1:${port}/${route}`, body);
type Win = { active: boolean; visible: boolean };
const win = async () => (JSON.parse(await bridge('state')) as { window: Win }).window;

// CPU seconds used so far, from ps's [[dd-]hh:]mm:ss.cc: top's own percent has one decimal.
const cpu = () => {
  const time = Bun.spawnSync(['ps', '-o', 'time=', '-p', pid]).stdout.toString().trim();
  if (!time) throw new Error(`no process ${pid}`);
  return time.split(/[-:]/).reduce((sum, part) => sum * 60 + Number(part), 0);
};

// The second sample of top covers the time between the two: power and idle wakeups.
async function top() {
  const args = ['-l', '2', '-s', String(seconds), '-pid', pid, '-stats', 'pid,cpu,power,idlew'];
  const out = await new Response(Bun.spawn(['top', ...args]).stdout).text();
  const rows = out.split('\n').filter((l) => l.trim().startsWith(pid));
  return rows.map((l) => l.trim().split(/\s+/));
}

console.log('| State | Frames | store / clock / page / other | CPU % | Power | Idle wakeups | Window |');
console.log('| --- | --- | --- | --- | --- | --- | --- |');
for (const name of names) {
  const { chat, window } = STATES[name] ?? {};
  if (chat) await post(`${server}/stub/chat`, chat);
  if (window) await bridge('window', window);
  if (name === 'inactive') Bun.spawnSync(['open', '-a', 'Finder']);
  await Bun.sleep(10_000);
  const before = await win();
  await bridge('frames');
  const [t0, c0] = [performance.now(), cpu()];
  const [first, second] = await top();
  const pct = ((cpu() - c0) / (performance.now() - t0)) * 100_000;
  const f = JSON.parse(await bridge('frames')) as {
    frames: number;
    seconds: number;
    sinceInput: number | null;
    by: Record<string, number>;
  };
  const after = await win();
  const same = before.visible === after.visible && before.active === after.active;
  const shown = `${after.visible ? 'visible' : 'not drawn'}, ${after.active ? 'active' : 'inactive'}${same ? '' : ', changed during the sample'}`;
  const input = f.sinceInput !== null && f.sinceInput < f.seconds ? ', input during the sample' : '';
  const by = ['store', 'clock', 'page', 'other'].map((k) => f.by[k]).join(' / ');
  console.log(
    `| ${name} | ${f.frames} in ${f.seconds.toFixed(0)} s | ${by} | ${pct.toFixed(2)} | ${second?.[2]} | ${first?.[3]} then ${second?.[3]} | ${shown}${input} |`,
  );
}
