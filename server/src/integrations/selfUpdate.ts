import { existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { errText } from '../../../shared/util.js';
import { HUB } from './assistant.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const APP = '/Applications/AgentView.app';

export type Run = (cmd: string[]) => Promise<string>;

const sh: Run = async (cmd) => {
  const p = Bun.spawn(cmd, { cwd: REPO, stdout: 'pipe', stderr: 'pipe' });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`${cmd.join(' ')}: ${err.trim() || code}`);
  return out;
};

// Fast-forwards a clean main to origin/main and returns the changed files; [] when there is nothing to take.
// Local commits or edits are left alone: the merge would not be a fast-forward, or the tree is dirty.
export async function pullMain(run: Run = sh) {
  if ((await run(['git', 'rev-parse', '--abbrev-ref', 'HEAD'])).trim() !== 'main') return [];
  if ((await run(['git', 'status', '--porcelain', '--untracked-files=no'])).trim()) return [];
  await run(['git', 'fetch', '-q', 'origin', 'main']);
  if (Number((await run(['git', 'rev-list', '--count', 'HEAD..origin/main'])).trim()) === 0) return [];
  const files = (await run(['git', 'diff', '--name-only', 'HEAD', 'origin/main'])).split('\n').filter(Boolean);
  await run(['git', 'merge', '--ff-only', '-q', 'origin/main']);
  return files;
}

// Whether pulled files need a server restart (serve.sh then reinstalls and rebuilds the web app).
export const needsRestart = (files: string[]) => files.some((f) => /^(server|web|shared)\/|^(bun\.lock|package\.json|serve\.sh)$/.test(f));

const STAMP = path.join(os.homedir(), '.agentview/app-built.sha');

// Whether the installed desktop app is older than the UI code: never built here, or web, shared or app changed since the
// commit it was built from.
export async function appStale(run: Run = sh, stamp = STAMP) {
  const built = existsSync(stamp) ? readFileSync(stamp, 'utf8').trim() : '';
  if (!built) return true;
  return Boolean((await run(['git', 'diff', '--name-only', built, 'HEAD', '--', 'web', 'shared', 'app']).catch(() => 'unknown')).trim());
}

// Builds the desktop window app and replaces the installed copy; it takes effect on the next launch. Log in ~/.agentview.
async function buildApp() {
  const log = openSync(path.join(os.homedir(), '.agentview/app-update.log'), 'w');
  const script = `bun run --cwd app build && rm -rf "${APP}" && cp -R app/src-tauri/target/release/bundle/macos/AgentView.app "${APP}"`;
  const head = (await sh(['git', 'rev-parse', 'HEAD'])).trim();
  if ((await Bun.spawn(['sh', '-c', script], { cwd: REPO, stdout: log, stderr: log }).exited) !== 0) return false;
  writeFileSync(STAMP, head);
  return true;
}

const notify = (text: string) => sh(['osascript', '-e', `display notification "${text}" with title "AgentView"`]).catch(() => {});

const isMain = () => new URL(HUB).hostname === 'localhost';
const off = () => Boolean(process.env.AGENTVIEW_NO_SELF_UPDATE);
let updating: Promise<void> | null = null;

// On a Mac that uses another Mac's hub: take new commits from main, rebuild the desktop app when it is older than the UI and say
// so, then restart the server (the host waits for busy chats). Runs when the main Mac announces a push, and once at start.
export function selfUpdate(restart: () => unknown) {
  if (isMain() || off()) return Promise.resolve();
  updating ??= (async () => {
    const files = await pullMain();
    if (existsSync(APP) && (await appStale())) await notify((await buildApp()) ? 'New desktop app installed: reopen AgentView.' : 'Desktop app build failed, see ~/.agentview/app-update.log.');
    if (needsRestart(files)) restart();
  })()
    .catch((err) => console.error('self update:', errText(err)))
    .finally(() => (updating = null));
  return updating;
}

// On the main Mac: when origin/main moves (a push from here), tell every other Mac on NetBird to update.
function announcePushes(peers: () => Promise<string[]>) {
  const head = () => sh(['git', 'rev-parse', 'origin/main']).then((h) => h.trim()).catch(() => '');
  let last: Promise<string> = head();
  setInterval(async () => {
    const [was, now] = [await last, await head()];
    last = Promise.resolve(now || was);
    if (!now || !was || now === was) return;
    for (const url of await peers()) fetch(`${url}/api/update`, { method: 'POST', signal: AbortSignal.timeout(10_000) }).catch(() => {});
  }, 60_000);
}

export function startSelfUpdate(restart: () => unknown, peers: () => Promise<string[]>) {
  if (off()) return;
  if (isMain()) return announcePushes(peers);
  setTimeout(() => selfUpdate(restart), 120_000);
}
