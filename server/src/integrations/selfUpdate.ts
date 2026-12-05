import { existsSync, openSync } from 'node:fs';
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

// What a pull needs: a server restart (serve.sh then reinstalls and rebuilds the web app) and a desktop app build.
export const needs = (files: string[]) => ({
  server: files.some((f) => /^(server|web|shared)\/|^(bun\.lock|package\.json|serve\.sh)$/.test(f)),
  app: files.some((f) => /^(web|shared|app)\//.test(f)),
});

// Builds the desktop window app and replaces the installed copy; it takes effect on the next launch. Log in ~/.agentview.
async function buildApp() {
  const log = openSync(path.join(os.homedir(), '.agentview/app-update.log'), 'w');
  const script = `bun run --cwd app build && rm -rf "${APP}" && cp -R app/src-tauri/target/release/bundle/macos/AgentView.app "${APP}"`;
  await Bun.spawn(['sh', '-c', script], { cwd: REPO, stdout: log, stderr: log }).exited;
}

// On a Mac that uses another Mac's hub (not the main one): take new commits from main every 10 minutes, so this Mac
// runs what the main Mac pushed. The desktop app builds first, then the server restarts; the host waits for busy chats.
export function startSelfUpdate(restart: () => unknown) {
  if (new URL(HUB).hostname === 'localhost' || process.env.AGENTVIEW_NO_SELF_UPDATE) return;
  const run = async () => {
    const n = needs(await pullMain());
    if (n.app && existsSync(APP)) await buildApp();
    if (n.server) restart();
  };
  const tick = () => run().catch((err) => console.error('self update:', errText(err)));
  setTimeout(tick, 120_000);
  setInterval(tick, 600_000);
}
