import { exec, type ExecError } from '../../../../shared/node/exec.js';
import type { GitRun } from '../../../../shared/protocol.js';

const KEEP = 200;
const TAIL = 4096;
const runs = new Map<string, GitRun[]>();
let nextId = 1;

const tail = (s = '') => (s.length > TAIL ? s.slice(-TAIL) : s);

// The last git runs in this folder, newest first.
export function gitOutput(cwd: string) {
  return { runs: [...(runs.get(cwd) ?? [])].reverse() };
}

function track(cwd: string, args: string[]) {
  const run: GitRun = { id: nextId++, args, at: Date.now(), running: true };
  const list = runs.get(cwd) ?? [];
  list.push(run);
  if (list.length > KEEP) list.splice(0, list.length - KEEP);
  runs.set(cwd, list);
  return (code: number | null, stdout?: string, stderr?: string) => {
    delete run.running;
    Object.assign(run, { ms: Date.now() - run.at, code, stdout: tail(stdout), stderr: tail(stderr) });
  };
}

export async function git(cwd: string, args: string[], ok = [0], env?: Record<string, string>, input?: string) {
  const done = track(cwd, args);
  try {
    // Long enough for a signing prompt or a slow hook, short enough that a request never hangs for good.
    const r = await exec('git', args, {
      cwd,
      input,
      maxBuffer: 64 * 1024 * 1024,
      timeout: 300_000,
      // biome-ignore lint/style/noProcessEnv: git inherits the server's environment
      ...(env && { env: { ...process.env, ...env } }),
    });
    done(0, r.stdout, r.stderr);
    return r.stdout;
  } catch (err) {
    const e = err as ExecError;
    const code = typeof e.code === 'number' ? e.code : null;
    done(code, e.stdout, e.stderr || e.message);
    if (code !== null && ok.includes(code)) return e.stdout ?? '';
    if (e.code === 'ENOENT') throw new Error('git is not installed');
    if (e.killed) throw new Error(`git ${args[0]} timed out after 300s`);
    throw new Error(e.stderr?.trim() || e.message);
  }
}
