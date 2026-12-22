import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { log } from '../log.js';
import { notifyMac, pidGuard, REPO, type RunCommand, runJob, type Spawn, sh, spawnLogged } from './buildJob.js';

const HOME = os.homedir();
export const APK_FAILED = 'Phone app build failed, see ~/.agentview/apk-build.log';

type ApkDeps = {
  run: RunCommand;
  spawn: Spawn;
  notify: (text: string) => unknown;
  // After each good build: the server sends app_update so connected phones install it.
  built: () => unknown;
  keystore: string;
  sdk: string;
  stamp: string;
  pid: string;
  log: string;
  off: () => boolean;
  now: () => number;
  limit: number;
};

// The phone app on a Mac that can sign it (the AgentView keystore and the Android SDK are here, so Labrat today):
// android/build.sh runs in the background when android/ changed since the last build, so /api/app.apk serves the
// current app. The build runs the unit tests first, so a red test leaves the old APK served.
export function apkBuilder(over: Partial<ApkDeps> = {}) {
  const d: ApkDeps = {
    run: sh,
    spawn: spawnLogged,
    notify: notifyMac,
    built: () => undefined,
    keystore: path.join(HOME, '.android-keys/agentview.keystore'),
    sdk: '/opt/homebrew/share/android-commandlinetools',
    stamp: path.join(HOME, '.agentview/apk-built.sha'),
    pid: path.join(HOME, '.agentview/apk-build.pid'),
    log: path.join(HOME, '.agentview/apk-build.log'),
    // biome-ignore lint/style/noProcessEnv: read per call, a switch sandbox.sh sets
    off: () => Boolean(process.env.AGENTVIEW_NO_SELF_UPDATE),
    now: Date.now,
    limit: 20 * 60_000,
    ...over,
  };
  const job = pidGuard(d.pid, d.limit, d.now);
  let current: Promise<void> | null = null;

  const enabled = () => !d.off() && existsSync(d.keystore) && existsSync(d.sdk);

  // Never built here, or android/ changed since the commit the APK was built from.
  async function stale() {
    const built = existsSync(d.stamp) ? readFileSync(d.stamp, 'utf8').trim() : '';
    if (!built) return true;
    const diff = await d.run(['git', 'diff', '--name-only', built, 'HEAD', '--', 'android']).catch(() => 'unknown');
    return Boolean(diff.trim());
  }

  const head = async () => (await d.run(['git', 'rev-parse', 'HEAD'])).trim();

  // Builds once when the APK is stale, and once more when a pull moved HEAD during the build. A failed or stopped
  // build says so once and waits for the next pull or start.
  function buildIfStale() {
    if (!enabled() || current || job.running()) return current ?? Promise.resolve();
    current = (async () => {
      while (await stale()) {
        const from = await head();
        const end = await runJob(d.spawn, job, ['nice', '-n', '15', './android/build.sh'], {
          cwd: REPO,
          // biome-ignore lint/style/noProcessEnv: gradle inherits the server's environment
          env: { ...process.env, ANDROID_HOME: d.sdk, GRADLE_IDLE_MS: '60000' },
          log: d.log,
          limit: d.limit,
        });
        if (end !== 'ok') {
          await d.notify(APK_FAILED);
          return;
        }
        writeFileSync(d.stamp, from);
        d.built();
        if ((await head()) === from) return;
      }
    })()
      .catch((err) => log('apk', 'build failed', err))
      .finally(() => (current = null));
    return current;
  }

  // After selfUpdate pulls: only a pull that touches android/ can make the APK stale.
  const afterPull = (files: string[]) =>
    files.some((f) => f.startsWith('android/')) ? buildIfStale() : Promise.resolve();

  const building = () => Boolean(current) || job.running();

  const onBuilt = (fn: () => unknown) => {
    d.built = fn;
  };

  return { sdk: d.sdk, enabled, stale, buildIfStale, afterPull, building, onBuilt };
}

export const phoneApp = apkBuilder();
