import { webkit } from '@playwright/test';

// Probe once before Playwright starts a fresh worker for every failed browser launch.
export default async function webkitSetup() {
  if (process.platform !== 'darwin' || process.env.PW_TEST_CONNECT_WS_ENDPOINT) return;
  try {
    const browser = await webkit.launch({ headless: true, timeout: 15_000 });
    await browser.close();
  } catch (error) {
    if (!String(error).includes('Abort trap: 6')) throw error;
    throw new Error(
      'macOS aborted WebKit before any tests ran. Run bun run e2e in a Mac session that allows GUI app registration.\n' +
        String(error),
    );
  }
}
