import { defineConfig } from '@playwright/test';
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const sh = (cmd: string) => execSync(cmd).toString().trim();
const listeners = (port: number) => sh(`lsof -ti tcp:${port} -sTCP:LISTEN || true`).split('\n').filter(Boolean);

// A server whose ancestors include a Playwright runner belongs to a run still going (another chat's).
function live(pid: string): boolean {
  for (let p = pid, i = 0; p && p !== '1' && i < 20; i++) {
    const [ppid = '', ...cmd] = sh(`ps -o ppid=,command= -p ${p} 2>/dev/null || true`).split(/\s+/);
    if (/playwright/.test(cmd.join(' '))) return true;
    p = ppid;
  }
  return false;
}

// A run cut short (a tool time limit, Ctrl-C twice) leaves its stub and Vite listening; the next run stops them first.
// In an agent's sandbox ps or kill may be denied, so the port is reported busy and the run takes the next pair.
function freePort(port: number): boolean {
  for (const pid of listeners(port)) {
    const cmd = sh(`ps -o command= -p ${pid} 2>/dev/null || true`);
    if (!/e2e\/stub\.ts|\/vite /.test(cmd) || live(pid)) return false;
    try {
      process.kill(Number(pid));
    } catch {
      return false;
    }
  }
  for (let i = 0; i < 50 && listeners(port).length; i++) execSync('sleep 0.1');
  return listeners(port).length === 0;
}

// Runs in parallel (two chats) each take their own pair of ports, so one never stops the other's servers. Workers
// inherit the ports through the environment.
if (process.env.TEST_WORKER_INDEX === undefined) {
  if (process.env.E2E_PORT || process.env.STUB_PORT) {
    for (const port of [Number(process.env.STUB_PORT ?? 7788), Number(process.env.E2E_PORT ?? 5199)])
      if (!freePort(port)) throw new Error(`port ${port} is taken`);
  } else {
    const k = Array.from({ length: 10 }, (_, i) => i).find((i) => freePort(7788 + i * 10) && freePort(5199 + i * 10));
    if (k === undefined) throw new Error('ten e2e port pairs are taken');
    process.env.E2E_PORT = String(5199 + k * 10);
    process.env.STUB_PORT = String(7788 + k * 10);
  }
}

const WEB = Number(process.env.E2E_PORT ?? 5199);
const STUB = Number(process.env.STUB_PORT ?? 7788);
const OUT = WEB === 5199 ? 'node_modules/.e2e-dist' : `node_modules/.e2e-dist-${WEB}`;
if (WEB === 7777 || STUB === 7777) throw new Error('e2e must not use port 7777, the live server');

// The last e2e build is reused while nothing it is built from changed since. Its index.html takes the build's start time,
// so a source saved while it ran still counts as newer.
const INPUTS = [
  'src',
  'public',
  '../shared',
  'index.html',
  'diagram.html',
  'codicons.ts',
  'vite.config.ts',
  'package.json',
];
function newest(path: string): number {
  if (!existsSync(path)) return 0;
  const s = statSync(path);
  if (!s.isDirectory()) return s.mtimeMs;
  return Math.max(
    s.mtimeMs,
    ...readdirSync(path)
      .filter((n) => n !== 'node_modules')
      .map((n) => newest(join(path, n))),
  );
}
const built = join(OUT, 'index.html');
const fresh = existsSync(built) && statSync(built).mtimeMs > Math.max(...INPUTS.map(newest));
const build = fresh
  ? ''
  : `touch ${OUT}.start && bunx vite build --base / --outDir ${OUT} --emptyOutDir --logLevel warn && touch -r ${OUT}.start ${built} && `;

// Web e2e suite: a Vite build previewed on :5199 proxies /api to the stub server on :7788 (E2E_PORT, STUB_PORT), never to
// a live server or the hub. The build loads a page in a few files; the dev server's hundreds of modules made screens time
// out under load.
export default defineConfig({
  testDir: 'e2e',
  globalSetup: './webkitSetup.ts',
  testMatch: '*.e2e.ts',
  workers: '50%',
  fullyParallel: true,
  forbidOnly: true,
  timeout: 15_000,
  expect: { timeout: 5_000 },
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${WEB}`,
    headless: true,
    serviceWorkers: 'block',
    // Menus, dialogs and toasts skip their open and close animations, so each click does not wait for them to settle.
    reducedMotion: 'reduce',
  },
  projects: [{ name: 'webkit', use: { browserName: 'webkit', viewport: { width: 1440, height: 900 } } }],
  webServer: [
    { command: 'bun e2e/stub.ts', port: STUB, reuseExistingServer: false, env: { STUB_PORT: String(STUB) } },
    {
      command: `${build}bunx vite preview --port ${WEB} --strictPort --bypass-lock --outDir ${OUT}`,
      port: WEB,
      timeout: 180_000,
      reuseExistingServer: false,
      env: { AV_PORT: String(STUB), E2E_PORT: String(WEB) },
    },
  ],
});
