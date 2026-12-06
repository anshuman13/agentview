import { defineConfig } from '@playwright/test';

const WEB = Number(process.env.E2E_PORT ?? 5199);
const STUB = Number(process.env.STUB_PORT ?? 7788);
if (WEB === 7777 || STUB === 7777) throw new Error('e2e must not use port 7777, the live server');

// Web e2e suite: Vite on :5199 proxies /api to the stub server on :7788 (E2E_PORT, STUB_PORT), never to a live server or the hub.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  workers: 2,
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
    { name: 'desktop', use: { channel: 'chrome', viewport: { width: 1280, height: 800 } } },
    { name: 'webkit', testMatch: /(design|layout|focus)\.e2e\.ts$/, use: { browserName: 'webkit', viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [
    { command: 'bun e2e/stub.ts', port: STUB, reuseExistingServer: false, env: { STUB_PORT: String(STUB) } },
    { command: `bun run dev --port ${WEB}`, port: WEB, reuseExistingServer: false, env: { AV_PORT: String(STUB), E2E_PORT: String(WEB) } },
  ],
});
