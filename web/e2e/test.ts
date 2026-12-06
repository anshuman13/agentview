import { test as base, expect, type BrowserContext } from '@playwright/test';

export { expect };
export type { Browser, BrowserContextOptions, Locator, Page, TestInfo } from '@playwright/test';

// Every e2e file imports `test` from here: any request to the live server on :7777 (http or ws) is blocked and fails the test with its URL.
const LIVE = /^(https?|wss?):\/\/(localhost|127\.0\.0\.1):7777(\/|$)/;
const hits: string[] = [];
const guarded = new WeakSet<BrowserContext>();
// Content security policy violations: the page logs each securitypolicyviolation event, and WebKit logs its own
// "Refused to" messages; any of them fails the test.
const CSP_TAG = 'CSP violation:';
const violations: string[] = [];
const reportViolations = (tag: string) =>
  document.addEventListener('securitypolicyviolation', (e) =>
    console.error(
      `${tag} ${e.violatedDirective} blocked ${e.blockedURI || 'inline'} in ${e.sourceFile || e.documentURI}`,
    ),
  );

async function guard(context: BrowserContext) {
  if (guarded.has(context)) return;
  guarded.add(context);
  await context.addInitScript(reportViolations, CSP_TAG);
  context.on('console', (msg) => {
    const text = msg.text();
    if (text.startsWith(CSP_TAG) || text.startsWith('Refused to')) violations.push(text);
  });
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
      expect(violations.splice(0), 'content security policy violations').toEqual([]);
    },
    { auto: true },
  ],
});
