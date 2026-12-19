import { existsSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// What the desktop app and phone app builders share: git in the repo, a detached build with its log, a pid file
// that outlives a server restart, and a macOS notification.

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export type RunCommand = (cmd: string[]) => Promise<string>;

export const sh: RunCommand = async (cmd) => {
  const p = Bun.spawn(cmd, { cwd: REPO, stdout: 'pipe', stderr: 'pipe' });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`${cmd.join(' ')}: ${err.trim() || code}`);
  return out;
};

export const notifyMac = (text: string) =>
  sh(['osascript', '-e', `display notification "${text}" with title "AgentView"`]).then(
    () => undefined,
    () => {
      // The notification only echoes what the log says; a Mac with osascript blocked still updates.
    },
  );

export type Spawn = (
  cmd: string[],
  opts: { cwd: string; env: Record<string, string | undefined>; log: string; signal?: AbortSignal },
) => { pid: number; exited: Promise<number> };

// Its own process group, so an abort stops the whole build (cargo, vite, gradle), not only the shell.
export const spawnLogged: Spawn = (cmd, { cwd, env, log, signal }) => {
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

export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
};

// A build outlives a server restart (its own process group), so its pid is kept on disk: a new server sees it and
// does not start a second build over the same folders. A dead pid, or one older than the limit, is stale.
export function pidGuard(file: string, limit: number, now: () => number) {
  return {
    running() {
      if (!existsSync(file)) return false;
      const pid = Number(readFileSync(file, 'utf8').trim());
      if (pid > 0 && alive(pid) && now() - statSync(file).mtimeMs <= limit) return true;
      rmSync(file, { force: true });
      return false;
    },
    hold: (pid: number) => writeFileSync(file, String(pid)),
    release: () => rmSync(file, { force: true }),
  };
}

export type JobEnd = 'ok' | 'failed' | 'stopped';

// Runs a detached build with its pid on disk while it runs; one that hangs past the limit is stopped.
export async function runJob(
  spawn: Spawn,
  guard: ReturnType<typeof pidGuard>,
  cmd: string[],
  opts: { cwd: string; env: Record<string, string | undefined>; log: string; limit: number },
): Promise<JobEnd> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), opts.limit);
  const proc = spawn(cmd, { cwd: opts.cwd, env: opts.env, log: opts.log, signal: stop.signal });
  guard.hold(proc.pid);
  const code = await proc.exited.finally(() => {
    clearTimeout(timer);
    guard.release();
  });
  if (stop.signal.aborted) return 'stopped';
  return code === 0 ? 'ok' : 'failed';
}
