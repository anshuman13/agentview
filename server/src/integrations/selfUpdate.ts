import { existsSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppState } from '../../../shared/protocol.js';
import { errText } from '../../../shared/util.js';
import { hubBase } from './assistant.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const APP = '/Applications/AgentView.app';

export type RunCommand = (cmd: string[]) => Promise<string>;

const sh: RunCommand = async (cmd) => {
  const p = Bun.spawn(cmd, { cwd: REPO, stdout: 'pipe', stderr: 'pipe' });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`${cmd.join(' ')}: ${err.trim() || code}`);
  return out;
};

// Fast-forwards a clean main to origin/main and returns the changed files; [] when there is nothing to take.
// Local commits or edits are left alone: the merge would not be a fast-forward, or the tree is dirty.
export async function pullMain(run: RunCommand = sh) {
  if ((await run(['git', 'rev-parse', '--abbrev-ref', 'HEAD'])).trim() !== 'main') return [];
  if ((await run(['git', 'status', '--porcelain', '--untracked-files=no'])).trim()) return [];
  await run(['git', 'fetch', '-q', 'origin', 'main']);
  if (Number((await run(['git', 'rev-list', '--count', 'HEAD..origin/main'])).trim()) === 0) return [];
  const files = (await run(['git', 'diff', '--name-only', 'HEAD', 'origin/main'])).split('\n').filter(Boolean);
  await run(['git', 'merge', '--ff-only', '-q', 'origin/main']);
  return files;
}

// Whether pulled files need a server restart (scripts/serve.sh, which the menu bar app reruns, then reinstalls and
// rebuilds the web app).
export const needsRestart = (files: string[]) =>
  files.some((f) => /^(server|web|shared)\/|^(bun\.lock|package\.json|(scripts\/)?serve\.sh)$/.test(f));

const STAMP = path.join(os.homedir(), '.agentview/app-built.sha');

// Whether the installed desktop app is older than the UI code: never built here, or web, shared or app changed since the
// commit it was built from.
export async function appStale(run: RunCommand = sh, stamp = STAMP) {
  const built = existsSync(stamp) ? readFileSync(stamp, 'utf8').trim() : '';
  if (!built) return true;
  return Boolean(
    (
      await run(['git', 'diff', '--name-only', built, 'HEAD', '--', 'web', 'shared', 'app']).catch(() => 'unknown')
    ).trim(),
  );
}

export type Spawn = (
  cmd: string[],
  opts: { cwd: string; env: Record<string, string | undefined>; log: string; signal?: AbortSignal },
) => { pid: number; exited: Promise<number> };

// Its own process group, so an abort stops the whole build (cargo, vite), not only the shell.
const spawnLogged: Spawn = (cmd, { cwd, env, log, signal }) => {
  const fd = openSync(log, 'w');
  const proc = Bun.spawn(cmd, { cwd, env, stdout: fd, stderr: fd, detached: true });
  signal?.addEventListener('abort', () => {
    try {
      process.kill(-proc.pid, 'SIGTERM');
    } catch {
      /* the build already ended */
    }
  });
  return { pid: proc.pid, exited: proc.exited };
};

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
};

const notifyMac = (text: string) =>
  sh(['osascript', '-e', `display notification "${text}" with title "AgentView"`]).then(
    () => undefined,
    () => {
      // The notification only echoes what the log says; a Mac with osascript blocked still updates.
    },
  );

// app/env.sh stops a build that would be signed ad hoc and says why on a line starting "AgentView signing:"; the
// notification names that reason, since "build failed" would send the user to a log for a certificate step.
export const SIGNING_FAILURE =
  'Desktop app not built: no AgentView Local signing certificate. Make one as docs/macs.md says, or set AGENTVIEW_ADHOC=1.';
export function failure(log: string) {
  const text = existsSync(log) ? readFileSync(log, 'utf8') : '';
  return text.includes('AgentView signing:')
    ? SIGNING_FAILURE
    : 'Desktop app build failed, see ~/.agentview/app-update.log.';
}

// biome-ignore lint/style/noProcessEnv: read per call, a switch sandbox.sh sets
const off = () => Boolean(process.env.AGENTVIEW_NO_SELF_UPDATE);

type AppDeps = {
  run: RunCommand;
  spawn: Spawn;
  notify: (text: string) => unknown;
  app: string;
  stamp: string;
  notified: string;
  log: string;
  off: () => boolean;
  now: () => number;
  limit: number;
};

// The installed desktop app: whether it is older than the UI, a notification once per installed build, and a build the user starts.
export function appUpdater(over: Partial<AppDeps> = {}) {
  const d: AppDeps = {
    run: sh,
    spawn: spawnLogged,
    notify: notifyMac,
    app: APP,
    stamp: STAMP,
    notified: path.join(os.homedir(), '.agentview/app-notified.sha'),
    log: path.join(os.homedir(), '.agentview/app-update.log'),
    off,
    now: Date.now,
    limit: 30 * 60_000,
    ...over,
  };
  let cached: { at: number; stale: boolean } | null = null;
  let building: Promise<boolean> | null = null;
  // The build outlives a server restart (its own process group), so its pid is kept on disk: a new server sees it
  // and does not start a second build over the same folders. A dead pid, or one older than the limit, is stale.
  const pidFile = path.join(path.dirname(d.stamp), 'app-build.pid');
  const running = () => {
    if (!existsSync(pidFile)) return false;
    const pid = Number(readFileSync(pidFile, 'utf8').trim());
    if (pid > 0 && alive(pid) && d.now() - statSync(pidFile).mtimeMs <= d.limit) return true;
    rmSync(pidFile, { force: true });
    return false;
  };

  async function state(): Promise<AppState> {
    if (d.off() || !existsSync(d.app)) return 'none';
    if (building || running()) return 'building';
    if (!cached || d.now() - cached.at > 60_000) cached = { at: d.now(), stale: await appStale(d.run, d.stamp) };
    return cached.stale ? 'ready' : 'current';
  }

  // Says "Desktop app update ready" once per installed app, not once per new commit; the build it was said for
  // survives restarts.
  async function notifyReady() {
    if ((await state()) !== 'ready') return;
    const was = built() || 'none';
    if (existsSync(d.notified) && readFileSync(d.notified, 'utf8').trim() === was) return;
    writeFileSync(d.notified, was);
    await d.notify('Desktop app update ready');
  }

  // Builds the desktop app at low priority and replaces the installed copy; one build at a time, also across restarts.
  function build() {
    if (!building && running()) return Promise.resolve(false);
    building ??= (async () => {
      // The new app is copied beside the installed one first, so a failed copy leaves the old app in place.
      const next = `${d.app}.new`;
      const script = `bun run --cwd app build && rm -rf "${next}" && cp -R app/src-tauri/target/release/bundle/macos/AgentView.app "${next}" && rm -rf "${d.app}" && mv "${next}" "${d.app}"`;
      const head = (await d.run(['git', 'rev-parse', 'HEAD'])).trim();
      // A build that hangs is stopped, or the status bar would say "Building desktop app" for good.
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), d.limit);
      const proc = d.spawn(['nice', '-n', '15', 'sh', '-c', script], {
        cwd: REPO,
        // biome-ignore lint/style/noProcessEnv: cargo inherits the server's environment
        env: { ...process.env, CARGO_BUILD_JOBS: '2' },
        log: d.log,
        signal: stop.signal,
      });
      writeFileSync(pidFile, String(proc.pid));
      const code = await proc.exited.finally(() => {
        clearTimeout(timer);
        rmSync(pidFile, { force: true });
      });
      const ok = code === 0 && !stop.signal.aborted;
      if (ok) writeFileSync(d.stamp, head);
      await d.notify(
        ok
          ? 'New desktop app installed: reopen AgentView.'
          : stop.signal.aborted
            ? 'Desktop app build took too long and was stopped, see ~/.agentview/app-update.log.'
            : failure(d.log),
      );
      return ok;
    })()
      .catch((err) => {
        console.error('app build:', errText(err));
        return false;
      })
      .finally(() => {
        building = null;
        cached = null;
      });
    return building;
  }

  // POST /api/update?app=1: starts a build when the app is stale and answers at once.
  async function request(): Promise<AppState> {
    const s = await state();
    if (s !== 'ready') return s;
    void build();
    return 'building';
  }

  // The commit the installed app was built from, so a window still running an older build can ask to be reopened.
  const built = () => (existsSync(d.stamp) ? readFileSync(d.stamp, 'utf8').trim() : '');

  return { state, notifyReady, build, request, built };
}

export const desktopApp = appUpdater();

const isMain = () => new URL(hubBase()).hostname === 'localhost';
let updating: Promise<void> | null = null;

// On a Mac that uses another Mac's hub: take new commits from main, say when the desktop app is older than the UI (the user
// starts the build), then restart the server (the host waits for busy chats). Runs when the main Mac announces a push, and
// once at start.
export function selfUpdate(
  restart: () => unknown,
  app: Pick<ReturnType<typeof appUpdater>, 'notifyReady'> = desktopApp,
) {
  if (isMain() || off()) return Promise.resolve();
  updating ??= (async () => {
    const files = await pullMain();
    await app.notifyReady();
    if (needsRestart(files)) restart();
  })()
    .catch((err) => console.error('self update:', errText(err)))
    .finally(() => (updating = null));
  return updating;
}

// On the main Mac: when origin/main moves (a push from here), tell every other Mac on NetBird to update.
function announcePushes(peers: () => Promise<string[]>) {
  const head = () =>
    sh(['git', 'rev-parse', 'origin/main'])
      .then((h) => h.trim())
      .catch(() => '');
  let last: Promise<string> = head();
  setInterval(async () => {
    const [was, now] = [await last, await head()];
    last = Promise.resolve(now || was);
    if (!now || !was || now === was) return;
    for (const url of await peers())
      fetch(`${url}/api/update`, { method: 'POST', signal: AbortSignal.timeout(10_000) }).catch(() => {
        // A Mac that is asleep or offline pulls the update itself when its own check runs.
      });
  }, 60_000);
}

export function startSelfUpdate(restart: () => unknown, peers: () => Promise<string[]>) {
  if (off()) return;
  if (isMain()) return announcePushes(peers);
  setTimeout(() => selfUpdate(restart), 120_000);
}
