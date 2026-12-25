import { eachChunk, exec } from '../../../../../../shared/node/exec.js';

const TAIL = 3000;
const GRACE_MS = 5000;

// $1 is the approved command, $2 its shell and $3 the host. The loop ends the whole group when the host is gone, so no
// check runs on beside the one that a new host starts.
const WRAP = `exec 2>&1
( (while kill -0 "$3" 2>/dev/null; do sleep 2; done; kill -KILL -$$) </dev/null >/dev/null 2>&1 & )
exec "$2" -lc "$1"`;

// The login shell knows the same tools as a terminal.
function shell() {
  // biome-ignore lint/style/noProcessEnv: the user's shell
  const own = process.env.SHELL ?? '';
  return /\/(zsh|bash)$/.test(own) ? own : '/bin/sh';
}

const signal = (pid: number, name: NodeJS.Signals) => {
  try {
    process.kill(pid, name);
  } catch {
    // it already exited
  }
};

// The process, its group and everything below it, also what moved to a group of its own.
async function family(root: number) {
  const { stdout } = await exec('ps', ['-axo', 'pid=,ppid='], { timeout: 5000 }).catch(() => ({ stdout: '' }));
  const all = stdout.split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const found = [root];
  for (const p of found) for (const [pid, parent] of all) if (parent === p) found.push(pid);
  return [-root, ...found];
}

// Runs the check command of a build. null when it was cut off by `cut`.
export async function runCheck(command: string, cwd: string, ms: number, cut: AbortSignal) {
  const proc = Bun.spawn(['/bin/sh', '-c', WRAP, 'sh', command, shell(), String(process.pid)], {
    cwd,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
    detached: true,
  });
  let late = false;
  let killing: Promise<void> | undefined;
  const kill = () => {
    killing ??= (async () => {
      const pids = await family(proc.pid);
      for (const pid of pids) signal(pid, 'SIGTERM');
      const gone = await Promise.race([proc.exited.then(() => true), Bun.sleep(GRACE_MS)]);
      // One that ignores the first signal gets no time when its parent has gone.
      if (gone) await Bun.sleep(100);
      for (const pid of pids) signal(pid, 'SIGKILL');
    })();
  };
  const timer = setTimeout(() => {
    late = true;
    kill();
  }, ms);
  if (cut.aborted) kill();
  cut.addEventListener('abort', kill, { once: true });
  let out = '';
  const reading = eachChunk(proc.stdout, (s) => {
    out = (out + s).slice(-TAIL);
  }).catch(() => undefined);
  const code = await proc.exited;
  clearTimeout(timer);
  cut.removeEventListener('abort', kill);
  await killing;
  // What the command left running in its group would keep the output open.
  signal(-proc.pid, 'SIGKILL');
  await Promise.race([reading, Bun.sleep(1000)]);
  if (cut.aborted) return null;
  const why = late
    ? `ran longer than ${ms < 60_000 ? `${ms / 1000} seconds` : `${Math.round(ms / 60_000)} minutes`} and was stopped`
    : `failed with code ${code}`;
  return { ok: code === 0 && !late, why, out: out.trim() };
}
