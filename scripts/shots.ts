// Pictures of the desktop app in light and dark, on one labelled sheet, from a hidden test copy on the stub.
//   bun scripts/shots.ts <screen>... [--steps "<bridge words>; ..."] [--before <commit or binary>] [--size WxH] [--large] [--look <id>] [--out <folder>] [--no-build]
//   bun scripts/shots.ts --all
// A screen is a page (home, usage, chat, ...; a wrong one lists them) or a chat's id. The steps run on every screen once it
// is open, in the words of scripts/desktop.ts: --steps 'click "Next"; hover Close; keys cmd+k'. `stub <path> <body>`
// posts to the stub first, such as 'stub /stub/build working'. Steps of one screen stand after its name and a colon:
// 'b2: click "Error messages"'; b1 to b4 are the stub's builds. --before puts the old version beside the new one; that
// version needs these bridge words too. A commit is built once and kept in ~/Library/Caches/agentview-shots.
// --look takes them in the colours of a look from Settings, such as violet or teal.
// --large fills the hub and tool pages with a year of use. --no-build takes the release build as it is.
// Prints the sheet, the single pictures and how long it took, and stops what it started.
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { bodyOf, call, words } from './desktopBridge';

const PAGES =
  'home tasks meetings wiki memory board projects jobs hub-search summary finance travel files search changes deploy github mcp usage settings design sketches needs all-chats chat'.split(
    ' ',
  );
const THEMES = ['light', 'dark'] as const;
const SHEET_W = 2880;
const repo = path.resolve(import.meta.dir, '..');
const testCopy = path.join(repo, 'scripts/desktop-test.sh');

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    all: { type: 'boolean' },
    steps: { type: 'string', default: '' },
    before: { type: 'string' },
    size: { type: 'string', default: '1440x900' },
    out: { type: 'string' },
    large: { type: 'boolean' },
    look: { type: 'string' },
    'no-build': { type: 'boolean' },
  },
});
const screens = flags.all ? PAGES : positionals;
if (!screens.length) {
  console.error(
    'usage: shots.ts <screen>... | --all [--steps "<bridge words>; ..."] [--before <commit or binary>] [--size WxH] [--large] [--look <id>] [--out <folder>] [--no-build]',
  );
  process.exit(2);
}
const stepsOf = (text: string) =>
  text
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
const steps = stepsOf(flags.steps);

async function run(cmd: string[], opts: { cwd?: string; env?: Record<string, string> } = {}): Promise<string> {
  const p = Bun.spawn(cmd, { cwd: opts.cwd ?? repo, env: { ...process.env, ...opts.env }, stderr: 'pipe' });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  if (await p.exited) throw new Error(`${cmd.slice(0, 3).join(' ')}: ${err.trim().split('\n').slice(-15).join('\n')}`);
  return out;
}

// The binary of an older commit, built in a worktree of its own that is removed again.
async function built(commit: string): Promise<string> {
  const hash = (await run(['git', 'rev-parse', '--verify', `${commit}^{commit}`])).trim();
  const cache = path.join(os.homedir(), 'Library/Caches/agentview-shots');
  const binary = path.join(cache, hash);
  if (existsSync(binary)) return binary;
  console.error(`building ${hash.slice(0, 9)}, this takes minutes the first time`);
  mkdirSync(cache, { recursive: true });
  const tree = mkdtempSync(path.join(os.tmpdir(), 'agentview-before-'));
  await run(['git', 'worktree', 'add', '--detach', tree, hash]);
  try {
    const target = path.join(cache, 'target');
    await run(['./env.sh', 'cargo', 'build'], {
      cwd: path.join(tree, 'desktop'),
      env: { CARGO_TARGET_DIR: target },
    });
    await run(['cp', path.join(target, 'debug/agentview'), binary]);
  } finally {
    await run(['git', 'worktree', 'remove', '--force', tree]);
  }
  return binary;
}

interface Copy {
  name: string;
  dir: string;
  server: string;
  bridge: number;
}

async function start(name: string, binary = path.join(repo, 'desktop/target/debug/agentview')): Promise<Copy> {
  const more = flags.large ? ['--large'] : [];
  // Counts as shown, or the hidden window would hold back what it draws.
  const env = { AGENTVIEW_AWAKE: '1' };
  const out = await run([testCopy, '--stub', '--idle', '--hidden', '--size', flags.size, ...more, '--binary', binary], {
    env,
  });
  const field = (key: string) => out.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1] ?? '';
  return { name, dir: field('dir'), server: field('server'), bridge: Number(field('bridge')) };
}

interface Picture {
  screen: string;
  label: string;
  file: string;
}

// Prints what the step did, since a label can stand in several places.
async function step(copy: Copy, text: string): Promise<void> {
  const [cmd = '', ...args] = words(text);
  if (cmd !== 'stub') return console.error(await call(copy.bridge, cmd, bodyOf(cmd, args)));
  const res = await fetch(copy.server + args[0], { method: 'POST', body: args.slice(1).join(' ') });
  if (!res.ok) throw new Error(`stub ${args[0]}: ${await res.text()}`);
}

// Says when a screen never came to rest, and takes the picture all the same.
async function settle(copy: Copy, what: string): Promise<void> {
  await call(copy.bridge, 'settle', '').catch((e: Error) => {
    console.error(`${what}: ${e.message}`);
  });
}

async function take(copy: Copy, out: string): Promise<Picture[]> {
  const made: Picture[] = [];
  // The chats with a build on the engine, which an idle stub leaves out.
  if (screens.some((s) => /^b\d(:|$)/.test(s))) {
    await step(copy, 'stub /stub/builds');
    await settle(copy, 'the list of chats');
  }
  for (const [i, screen] of screens.entries()) {
    const [, name = screen, own = ''] = screen.match(/^([^:]+):(.*)$/s) ?? [];
    // An earlier screen may have made it narrow.
    if (screens.some((s) => s.includes(':'))) await call(copy.bridge, 'window', `size ${flags.size.replace('x', ' ')}`);
    await call(copy.bridge, 'open', name);
    await settle(copy, name);
    for (const s of [...steps, ...stepsOf(own)]) {
      await step(copy, s);
      await settle(copy, `${screen}, ${s}`);
    }
    for (const theme of THEMES) {
      const label = [screen.length > 40 ? `${screen.slice(0, 40)}…` : screen, theme, copy.name]
        .filter(Boolean)
        .join(', ');
      const title = own ? [`${i + 1}-${name}`, theme, copy.name].filter(Boolean).join(', ') : label;
      const file = path.join(out, `${title.replaceAll(', ', '-').replaceAll(/[^\w.-]/g, '_')}.png`);
      await call(copy.bridge, 'theme', [theme, flags.look].filter(Boolean).join(' '));
      await settle(copy, label);
      await call(copy.bridge, 'shot', file);
      made.push({ screen, label, file });
    }
  }
  return made;
}

const before = flags.before && (existsSync(flags.before) ? path.resolve(flags.before) : await built(flags.before));
if (!flags['no-build']) await run(['./env.sh', 'cargo', 'build'], { cwd: path.join(repo, 'desktop') });
const began = performance.now();
const out = flags.out ? path.resolve(flags.out) : mkdtempSync(path.join(os.tmpdir(), 'agentview-shots-'));
mkdirSync(out, { recursive: true });
const started = await Promise.allSettled([start(before ? 'after' : ''), ...(before ? [start('before', before)] : [])]);
const copies = started.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
try {
  for (const s of started) if (s.status === 'rejected') throw s.reason;
  const taken = await Promise.all(copies.map((c) => take(c, out)));
  const stepped = screens.some((s) => s.includes(':'));
  // A screen's pictures side by side; many screens share a row to keep the sheet readable.
  const perScreen = THEMES.length * copies.length;
  const columns = perScreen * (screens.length > 6 && perScreen === 2 ? (stepped ? 2 : 3) : 1);
  const cells = screens.flatMap((screen) => taken.flat().filter((p) => p.screen === screen));
  const sheet = path.join(out, 'sheet.png');
  const width = Math.min(1200, Math.floor(SHEET_W / columns));
  const lines = cells.map((p) => `${p.label}\t${p.file}`);
  const body = [sheet, `${columns} ${width}`, ...lines].join('\n');
  const [first] = copies;
  if (first) await call(first.bridge, 'sheet', body);
  console.log(`sheet ${sheet}`);
  for (const p of cells) console.log(p.file);
  console.log(`${cells.length} pictures in ${((performance.now() - began) / 1000).toFixed(1)} s`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await Promise.all(copies.map((c) => run([testCopy, 'stop', c.dir])));
}
