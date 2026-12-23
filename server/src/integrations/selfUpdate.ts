import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppState } from '../../../shared/protocol.js';
import { log } from '../log.js';
import { type apkBuilder, phoneApp } from './apkBuild.js';
import { hubRunsHere } from './assistant.js';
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

const STAMP = path.join(os.homedir(), '.agentview/app-built.sha');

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
  notified: string;
  log: string;
  off: () => boolean;
  now: () => number;
  limit: number;
};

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
  const job = pidGuard(path.join(path.dirname(d.stamp), 'app-build.pid'), d.limit, d.now);

  async function state(): Promise<AppState> {
    const installed = [d.app, path.join(path.dirname(d.app), OLD_NAME)].some((app) => existsSync(app));
    if (d.off() || !installed) return 'none';
    if (building || job.running()) return 'building';
    if (!cached || d.now() - cached.at > 60_000) cached = { at: d.now(), stale: await appStale(d.run, d.stamp) };
    return cached.stale ? 'ready' : 'current';
  }

  async function notifyReady() {
    if ((await state()) !== 'ready') return;
    const was = built() || 'none';
    if (existsSync(d.notified) && readFileSync(d.notified, 'utf8').trim() === was) return;
    writeFileSync(d.notified, was);
    await d.notify('Desktop app update ready');
  }

  function build() {
    if (!building && job.running()) return Promise.resolve(false);
    building ??= (async () => {
      // install.sh moves the new app beside the installed one first, so a failed move leaves the old app in place.
      const script = `sh desktop/install.sh "${d.app}"`;
      const head = (await d.run(['git', 'rev-parse', 'HEAD'])).trim();
      // A build that hangs is stopped, or the status bar would say "Building desktop app" for good.
      const end = await runJob(d.spawn, job, ['nice', '-n', '15', 'sh', '-c', script], {
        cwd: REPO,
        // biome-ignore lint/style/noProcessEnv: cargo inherits the server's environment
        env: { ...process.env, CARGO_BUILD_JOBS: '2' },
        log: d.log,
        limit: d.limit,
      });
      const ok = end === 'ok';
      if (ok) writeFileSync(d.stamp, head);
      await d.notify(
        ok
          ? 'New desktop app installed: reopen Mekk.'
          : end === 'stopped'
            ? 'Desktop app build took too long and was stopped, see ~/.agentview/app-update.log.'
            : 'Desktop app build failed, see ~/.agentview/app-update.log.',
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

  // The commit the installed app was built from, so a window still running an older build can ask to be reopened.
  const built = () => (existsSync(d.stamp) ? readFileSync(d.stamp, 'utf8').trim() : '');

  return { state, notifyReady, build, request, built };
}

export const desktopApp = appUpdater();

const PULL_EVERY = 5 * 60_000;
let updating: Promise<void> | null = null;
let tellPeers: () => Promise<unknown> = () => Promise.resolve();

export function selfUpdate(
  restart: () => unknown,
  app: Pick<ReturnType<typeof appUpdater>, 'notifyReady'> = desktopApp,
  phone: Pick<ReturnType<typeof apkBuilder>, 'afterPull'> = phoneApp,
) {
  if (off()) return Promise.resolve();
  updating ??= (async () => {
    await renameOrigin().catch((err) => log('update', 'origin rename failed', err));
    const files = await pullMain();
    await app.notifyReady();
    // The phone build is detached, so the restart below does not stop it.
    void phone.afterPull(files);
    if (hubRunsHere()) {
      // Before the restart, which would end the timer that watches for a new origin/main.
      if (files.length) await tellPeers();
      if (hubNeedsRestart(files)) await restartHub(files).catch((err) => log('update', 'hub restart failed', err));
    }
    if (needsRestart(files)) restart();
  })()
    .catch((err) => log('update', 'self update failed', err))
    .finally(() => (updating = null));
  return updating;
}

const announce = async (peers: () => Promise<string[]>) =>
  Promise.all(
    (await peers()).map((url) =>
      fetch(`${url}/api/update`, { method: 'POST', signal: AbortSignal.timeout(10_000) }).catch(() => {
        // A Mac that is asleep or offline pulls the update itself when its own check runs.
      }),
    ),
  );

// A push made on the hub's Mac moves origin/main without a pull, so the ref is watched too.
function announcePushes() {
  const head = () =>
    sh(['git', 'rev-parse', 'origin/main'])
      .then((h) => h.trim())
      .catch(() => '');
  let last: Promise<string> = head();
  setInterval(async () => {
    const [was, now] = [await last, await head()];
    last = Promise.resolve(now || was);
    if (now && was && now !== was) await tellPeers();
  }, 60_000);
}

export function startSelfUpdate(restart: () => unknown, peers: () => Promise<string[]>) {
  if (off()) return;
  setTimeout(() => selfUpdate(restart), 120_000);
  if (!hubRunsHere()) return;
  tellPeers = () => announce(peers);
  announcePushes();
  setInterval(() => selfUpdate(restart), PULL_EVERY);
}
