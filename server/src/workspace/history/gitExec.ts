import { exec, type ExecError } from '../../../../shared/node/exec.js';
import type { GitRun } from '../../../../shared/protocol.js';

const KEEP = 200;
const TAIL = 4096;
// Writes have their own list, so status polls and graph pages never push a failed push off it.
const reads = new Map<string, GitRun[]>();
const writes = new Map<string, GitRun[]>();
let nextId = 1;

const tail = (s = '') => (s.length > TAIL ? s.slice(-TAIL) : s);

// The last git runs in this folder, newest first.
export function gitOutput(cwd: string) {
  return { runs: [...(reads.get(cwd) ?? []), ...(writes.get(cwd) ?? [])].sort((a, b) => b.id - a.id) };
}

function track(cwd: string, args: string[], write: boolean) {
  const run: GitRun = { id: nextId++, args, at: Date.now(), running: true, ...(write && { write: true as const }) };
  const runs = write ? writes : reads;
  const list = runs.get(cwd) ?? [];
  list.push(run);
  if (list.length > KEEP) list.splice(0, list.length - KEEP);
  runs.set(cwd, list);
  const output = (stream: 'stdout' | 'stderr', text: string) => {
    run[stream] = tail((run[stream] ?? '') + text);
  };
  const done = (code: number | null, stdout?: string, stderr?: string) => {
    delete run.running;
    Object.assign(run, { ms: Date.now() - run.at, code, stdout: tail(stdout), stderr: tail(stderr) });
  };
  return { done, output };
}

export const git = (cwd: string, args: string[], ok = [0], env?: Record<string, string>, input?: string) =>
  run(cwd, args, ok, env, input, false);

// A git command that changes the repo; Git Output keeps it in the writes list.
export const writeGit = (cwd: string, args: string[], env?: Record<string, string>, input?: string) =>
  run(cwd, args, [0], env, input, true);

async function run(
  cwd: string,
  args: string[],
  ok: number[],
  env: Record<string, string> | undefined,
  input: string | undefined,
  write: boolean,
) {
  const { done, output } = track(cwd, args, write);
  try {
    // Long enough for a signing prompt or a slow hook, short enough that a request never hangs for good.
    const r = await exec('git', args, {
      cwd,
      input,
      ...(write && { onOutput: output }),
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
