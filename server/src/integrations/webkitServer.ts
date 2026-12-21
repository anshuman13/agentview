import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { failed } from '../../../shared/node/json.js';

// A sandboxed agent (Codex, unattended Claude) cannot reach Launch Services, so macOS aborts WebKit. The server runs
// outside the sandbox and starts a Playwright server in the repo's web folder, which the e2e suite connects to.
const IDLE_MS = 30 * 60_000;
const FIRST_PORT = 9323;

type Running = { port: number; proc: Bun.Subprocess; timer: Timer };
const running = new Map<string, Running>();

const listening = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    s.once('connect', () => {
      s.end();
      resolve(true);
    });
    s.once('error', () => resolve(false));
  });

async function freePort() {
  const taken = new Set([...running.values()].map((r) => r.port));
  for (let p = FIRST_PORT; p < FIRST_PORT + 50; p++) if (!taken.has(p) && !(await listening(p))) return p;
  throw new Error('no free port for the WebKit server');
}

function stop(web: string) {
  const r = running.get(web);
  if (!r) return;
  clearTimeout(r.timer);
  r.proc.kill();
  running.delete(web);
}

const idle = (web: string) => setTimeout(() => stop(web), IDLE_MS);

export async function webkitServer(dir: string) {
  const web = path.resolve(dir, 'web');
  if (!path.isAbsolute(dir) || !existsSync(path.join(web, 'playwright.config.ts')))
    return failed(400, 'dir must be an AgentView repo');
  const r = running.get(web);
  if (r && r.proc.exitCode === null && (await listening(r.port))) {
    clearTimeout(r.timer);
    r.timer = idle(web);
    return { endpoint: `ws://127.0.0.1:${r.port}/` };
  }
  stop(web);
  const port = await freePort();
  const proc = Bun.spawn(
    [process.execPath, 'x', 'playwright', 'run-server', '--host', '127.0.0.1', '--port', String(port)],
    {
      cwd: web,
      stdout: 'ignore',
      stderr: 'ignore',
    },
  );
  running.set(web, { port, proc, timer: idle(web) });
  for (let i = 0; i < 100 && !(await listening(port)); i++) {
    if (proc.exitCode !== null) break;
    await Bun.sleep(100);
  }
  if (!(await listening(port))) {
    stop(web);
    return failed(500, 'the WebKit server did not start');
  }
  return { endpoint: `ws://127.0.0.1:${port}/` };
}
