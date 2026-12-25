// Programs that outlive the command that started them, known by process id and start time: macOS gives an id to another
// program once the first is gone.
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';

export type Proc = { pid: number; started: string };

// When the process started, or nothing when it is gone or only waits for its parent to notice.
function startOf(pid: number): string {
  const ps = Bun.spawnSync(['ps', '-o', 'stat=,lstart=', '-p', String(pid)], { env: { ...process.env, LC_ALL: 'C' } });
  const [stat = '', ...started] = ps.stdout.toString().trim().split(/\s+/);
  return stat.startsWith('Z') ? '' : started.join(' ');
}

export const procOf = (pid: number): Proc => ({ pid, started: startOf(pid) });

export const isAlive = (proc: Proc | undefined): proc is Proc => !!proc?.started && startOf(proc.pid) === proc.started;

export function start(cmd: string[], log: string, env: Record<string, string> = {}): Proc {
  const out = openSync(log, 'w');
  const child = spawn(cmd[0], cmd.slice(1), {
    detached: true,
    stdio: ['ignore', out, out],
    env: { ...process.env, ...env },
  });
  closeSync(out);
  // Without a listener a missing program ends this command before the line below can say so.
  child.on('error', () => undefined);
  child.unref();
  if (!child.pid) throw new Error(`could not start ${cmd[0]}`);
  return procOf(child.pid);
}

function signal(proc: Proc, name: 'SIGTERM' | 'SIGKILL') {
  try {
    if (isAlive(proc)) process.kill(proc.pid, name);
  } catch (e) {
    // It ended in between.
    if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e;
  }
}

export async function stop(proc: Proc | undefined): Promise<boolean> {
  if (!isAlive(proc)) return false;
  signal(proc, 'SIGTERM');
  for (let i = 0; i < 100 && isAlive(proc); i++) await Bun.sleep(100);
  signal(proc, 'SIGKILL');
  return true;
}

const lastLines = (text: string) => text.trim().split('\n').slice(-15).join('\n');

// Asks until the answer is yes. A program that ended meanwhile fails with the end of its log.
export async function until(what: string, seconds: number, ready: () => Promise<boolean>, by?: [Proc, string]) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await Bun.sleep(100)) {
    if (await ready()) return;
    if (by && !isAlive(by[0])) throw new Error(`${what} ended:\n${lastLines(readFileSync(by[1], 'utf8'))}`);
  }
  throw new Error(`${what} did not answer in ${seconds} s${by ? `, see ${by[1]}` : ''}`);
}

// A command that ends by itself, with what it printed.
export async function run(cmd: string[], seconds: number, cwd?: string, env: Record<string, string> = {}) {
  const p = Bun.spawn(cmd, {
    cwd,
    env: { ...process.env, ...env },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: seconds * 1000,
  });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  const code = await p.exited;
  if (p.signalCode) throw new Error(`${cmd.slice(0, 4).join(' ')}: stopped, after ${seconds} s at most`);
  if (code) throw new Error(`${cmd.slice(0, 4).join(' ')}: ${lastLines(err.trim() || out)}`);
  return out;
}
