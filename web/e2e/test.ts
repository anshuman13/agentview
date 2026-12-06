import { test as base, expect, type BrowserContext } from '@playwright/test';

export { expect };
export type { Browser, BrowserContextOptions, Locator, Page, TestInfo } from '@playwright/test';

// Every e2e file imports `test` from here: any request to the live server on :7777 (http or ws) is blocked and fails the test with its URL.
const LIVE = /^(https?|wss?):\/\/(localhost|127\.0\.0\.1):7777(\/|$)/;
const hits: string[] = [];
const guarded = new WeakSet<BrowserContext>();

async function guard(context: BrowserContext) {
  if (guarded.has(context)) return;
  guarded.add(context);
  await context.route(LIVE, (route) => {
    hits.push(route.request().url());
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket(LIVE, (ws) => {
    hits.push(ws.url());
    return ws.close();
  });
}

export const test = base.extend<{ liveCheck: void }, { liveGuard: void }>({
  liveGuard: [
    async ({ browser }, use) => {
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await newContext(options);
        await guard(context);
        return context;
      };
      await use();
      browser.newContext = newContext;
    },
    { scope: 'worker', auto: true },
  ],
  liveCheck: [
    async ({ context }, use) => {
      await guard(context);
      await use();
      const seen = hits.splice(0);
      expect(seen, 'requests to the live server on :7777').toEqual([]);
    },
    { auto: true },
  ],
});
