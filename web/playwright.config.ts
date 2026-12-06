import { defineConfig } from '@playwright/test';
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const WEB = Number(process.env.E2E_PORT ?? 5199);
const STUB = Number(process.env.STUB_PORT ?? 7788);
const OUT = 'node_modules/.e2e-dist';
if (WEB === 7777 || STUB === 7777) throw new Error('e2e must not use port 7777, the live server');

// A run cut short (a tool time limit, Ctrl-C twice) leaves its stub and Vite listening; the next run stops them first.
function freePort(port: number) {
  const pids = execSync(`lsof -ti tcp:${port} -sTCP:LISTEN || true`).toString().split('\n').filter(Boolean);
  for (const pid of pids) {
    const cmd = execSync(`ps -o command= -p ${pid} || true`).toString();
    if (!/e2e\/stub\.ts|\/vite /.test(cmd)) throw new Error(`port ${port} is taken by ${cmd.trim()}`);
    process.kill(Number(pid));
  }
  for (let i = 0; i < 50 && execSync(`lsof -ti tcp:${port} -sTCP:LISTEN || true`).toString().trim(); i++) execSync('sleep 0.1');
}
if (process.env.TEST_WORKER_INDEX === undefined) [STUB, WEB].forEach(freePort);

// The last e2e build is reused while nothing it is built from changed since.
const INPUTS = ['src', 'public', '../shared', 'index.html', 'diagram.html', 'codicons.ts', 'vite.config.ts', 'package.json'];
function newest(path: string): number {
  if (!existsSync(path)) return 0;
  const s = statSync(path);
  if (!s.isDirectory()) return s.mtimeMs;
  return Math.max(s.mtimeMs, ...readdirSync(path).filter((n) => n !== 'node_modules').map((n) => newest(join(path, n))));
}
const built = join(OUT, 'index.html');
const fresh = existsSync(built) && statSync(built).mtimeMs > Math.max(...INPUTS.map(newest));
const build = fresh ? '' : `bunx vite build --base / --outDir ${OUT} --emptyOutDir --logLevel warn && `;

// Web e2e suite: a Vite build previewed on :5199 proxies /api to the stub server on :7788 (E2E_PORT, STUB_PORT), never to
// a live server or the hub. The build loads a page in a few files; the dev server's hundreds of modules made screens time
// out under load.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  workers: 4,
  fullyParallel: true,
  forbidOnly: true,
  timeout: 15_000,
  expect: { timeout: 5_000 },
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${WEB}`,
    headless: true,
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'desktop', testIgnore: /layout\.e2e\.ts$/, use: { channel: 'chrome', viewport: { width: 1280, height: 800 } } },
    { name: 'webkit', testMatch: /(design|layout|focus)\.e2e\.ts$/, use: { browserName: 'webkit', viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [
    { command: 'bun e2e/stub.ts', port: STUB, reuseExistingServer: false, env: { STUB_PORT: String(STUB) } },
    {
      command: `${build}bunx vite preview --port ${WEB} --strictPort --outDir ${OUT}`,
      port: WEB, timeout: 180_000, reuseExistingServer: false, env: { AV_PORT: String(STUB), E2E_PORT: String(WEB) },
    },
  ],
});
