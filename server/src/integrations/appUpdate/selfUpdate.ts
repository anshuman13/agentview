import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppState } from '../../../../shared/protocol.js';
import { log } from '../../log.js';
import { type apkBuilder, phoneApp } from './apkBuild.js';
import { hubRunsHere } from '../assistant.js';
import { notifyMac, pidGuard, REPO, type RunCommand, runJob, type Spawn, sh, spawnLogged } from './buildJob.js';

const APP = '/Applications/Mekk.app';
const OLD_NAME = 'AgentView.app';

// The repo is renamed from agentview to mekk. origin follows once the new address answers, and keeps its host part,
// which can be an ssh alias.
export async function renameOrigin(run: RunCommand = sh) {
  const url = (await run(['git', 'config', '--get', 'remote.origin.url'])).trim();
  const next = url.replace(/([/:])agentview(\.git)?$/, '$1mekk$2');
  if (next === url) return;
  const answers = await run(['git', 'ls-remote', '--exit-code', next, 'refs/heads/main']).then(
    () => true,
    () => false,
  );
  if (answers) await run(['git', 'remote', 'set-url', 'origin', next]);
}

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

// Whether pulled files need a server restart (scripts/serve.sh, which the menu bar app reruns, then reinstalls).
export const needsRestart = (files: string[]) =>
  files.some((f) => /^(server|shared)\/|^(bun\.lock|package\.json|(scripts\/)?serve\.sh)$/.test(f));

// The hub is its own process (launchd), so a server restart does not give it new code.
export const hubNeedsRestart = (files: string[]) =>
  files.some((f) => /^(assistant|shared)\/|^(bun\.lock|package\.json)$/.test(f));

async function restartHub(files: string[]) {
  if (files.includes('bun.lock')) await sh(['bun', 'install']);
  await sh(['launchctl', 'kickstart', '-k', `gui/${os.userInfo().uid}/no.pradhan.assistant`]);
}

const STAMP = path.join(os.homedir(), '.mekk/app-built.sha');

// Whether the installed desktop app is older than its code: never built here, or desktop or shared changed since the
// commit it was built from.
export async function appStale(run: RunCommand = sh, stamp = STAMP) {
  const built = existsSync(stamp) ? readFileSync(stamp, 'utf8').trim() : '';
  if (!built) return true;
  return Boolean(
    (await run(['git', 'diff', '--name-only', built, 'HEAD', '--', 'desktop', 'shared']).catch(() => 'unknown')).trim(),
  );
}

// biome-ignore lint/style/noProcessEnv: read per call, a switch sandbox.sh sets
const off = () => Boolean(process.env.AGENTVIEW_NO_SELF_UPDATE);

type AppDeps = {
  run: RunCommand;
  spawn: Spawn;
  notify: (text: string) => unknown;
  app: string;
  stamp: string;
  tried: string;
  log: string;
  off: () => boolean;
  now: () => number;
  limit: number;
  again: number;
};

export function appUpdater(over: Partial<AppDeps> = {}) {
  const d: AppDeps = {
    run: sh,
    spawn: spawnLogged,
    notify: notifyMac,
    app: APP,
    stamp: STAMP,
    tried: path.join(os.homedir(), '.mekk/app-tried.sha'),
    log: path.join(os.homedir(), '.mekk/app-update.log'),
    off,
    now: Date.now,
    limit: 30 * 60_000,
    again: 5 * 60_000,
    ...over,
  };
  let cached: { at: number; stale: boolean } | null = null;
  let building: Promise<boolean> | null = null;
  let later: ReturnType<typeof setTimeout> | undefined;
  const job = pidGuard(path.join(path.dirname(d.stamp), 'app-build.pid'), d.limit, d.now);

  async function state(): Promise<AppState> {
    const installed = [d.app, path.join(path.dirname(d.app), OLD_NAME)].some((app) => existsSync(app));
    if (d.off() || !installed) return 'none';
    if (building || job.running()) return 'building';
    if (!cached || d.now() - cached.at > 60_000) cached = { at: d.now(), stale: await appStale(d.run, d.stamp) };
    return cached.stale ? 'ready' : 'current';
  }

  // Builds an app older than its code, once per commit: a build that failed waits for the next commit or a click. While
  // one runs, also one from before a server restart, it looks again later, since that one may miss the newest commit.
  async function follow() {
    clearTimeout(later);
    cached = null;
    const s = await state();
    if (s === 'building') {
      later = setTimeout(() => void follow().catch((err) => log('update', 'app build failed', err)), d.again);
      later.unref();
    }
    if (s !== 'ready') return;
    const head = (await d.run(['git', 'rev-parse', 'HEAD'])).trim();
    if (existsSync(d.tried) && readFileSync(d.tried, 'utf8').trim() === head) return;
    writeFileSync(d.tried, head);
    void build();
  }

  function build() {
    if (!building && job.running()) return Promise.resolve(false);
    building ??= (async () => {
      // install.sh moves the new app beside the installed one first, so a failed move leaves the old app in place.
      // The stamp is part of the script, as the server may restart before the build ends.
      const script = 'sh desktop/install.sh "$1" && printf %s "$2" > "$3"';
      const head = (await d.run(['git', 'rev-parse', 'HEAD'])).trim();
      // A build that hangs is stopped, or the status bar would say "Building desktop app" for good.
      const end = await runJob(d.spawn, job, ['nice', '-n', '15', 'sh', '-c', script, 'sh', d.app, head, d.stamp], {
        cwd: REPO,
        // biome-ignore lint/style/noProcessEnv: cargo inherits the server's environment
        env: { ...process.env, CARGO_BUILD_JOBS: '2' },
        log: d.log,
        limit: d.limit,
      });
      const ok = end === 'ok';
      // The app restarts by itself, so only a build without a result is news.
      if (!ok)
        await d.notify(
          end === 'stopped'
            ? 'Desktop app build took too long and was stopped, see ~/.mekk/app-update.log.'
            : 'Desktop app build failed, see ~/.mekk/app-update.log.',
        );
      return ok;
    })()
      .catch((err) => {
        log('update', 'app build failed', err);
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

  // The commit the installed app was built from, so a window still running an older build can restart.
  const built = () => (existsSync(d.stamp) ? readFileSync(d.stamp, 'utf8').trim() : '');

  return { state, follow, build, request, built };
}

export const desktopApp = appUpdater();

let updating: Promise<void> | null = null;

export function selfUpdate(
  restart: () => unknown,
  app: Pick<ReturnType<typeof appUpdater>, 'follow'> = desktopApp,
  phone: Pick<ReturnType<typeof apkBuilder>, 'afterPull'> = phoneApp,
) {
  if (off()) return Promise.resolve();
  updating ??= (async () => {
    await renameOrigin().catch((err) => log('update', 'origin rename failed', err));
    const files = await pullMain();
    // Both app builds are detached, so the restart below does not stop them.
    await app.follow();
    void phone.afterPull(files);
    if (hubRunsHere() && hubNeedsRestart(files))
      await restartHub(files).catch((err) => log('update', 'hub restart failed', err));
    if (needsRestart(files)) restart();
  })()
    .catch((err) => log('update', 'self update failed', err))
    .finally(() => (updating = null));
  return updating;
}

// Passes the update signal on to the other Macs. One that is asleep or offline updates when its server next starts.
export const tellPeers = async (peers: string[], send: typeof fetch = fetch) =>
  Promise.all(
    peers.map(async (url) => {
      const sent = send(`${url}/api/update`, { method: 'POST', signal: AbortSignal.timeout(10_000) });
      return { url, ok: await sent.then((r) => r.ok).catch(() => false) };
    }),
  );

export function startSelfUpdate(restart: () => unknown) {
  if (!off()) setTimeout(() => selfUpdate(restart), 120_000);
}
