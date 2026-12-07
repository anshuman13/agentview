// First paint and script bytes per screen on the e2e stub, for the performance audit. It lives outside web/e2e so the
// normal suite skips it; copy it in to run:
//   cp scripts/audit/firstPaint.e2e.ts web/e2e/ && (cd web && bunx playwright test firstPaint --workers 1); rm web/e2e/firstPaint.e2e.ts
import { test } from './test';

const SCREENS = ['/', '/?chat=c1', '/?chat=c3', '/?view=assistant', '/?page=usage', '/?page=mcp', '/?page=sketches'];
const RUNS = 5;

test('first paint per screen', async ({ page }) => {
  test.setTimeout(120_000);
  const rows: string[] = [];
  for (const url of SCREENS) {
    const paints: number[] = [];
    const loads: number[] = [];
    let js = 0;
    let files = 0;
    for (let i = 0; i < RUNS; i++) {
      const sizes: number[] = [];
      const onResponse = (r: { url(): string; body(): Promise<Buffer> }) => {
        if (/\.(js|css)$/.test(new URL(r.url()).pathname))
          r.body().then(
            (b) => sizes.push(b.length),
            () => sizes.push(0),
          );
      };
      page.on('response', onResponse);
      await page.goto(url, { waitUntil: 'networkidle' });
      page.off('response', onResponse);
      const t = await page.evaluate(() => {
        const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
        return { fcp, load: nav?.loadEventEnd ?? 0 };
      });
      paints.push(t.fcp);
      loads.push(t.load);
      js = sizes.reduce((a, b) => a + b, 0);
      files = sizes.length;
    }
    const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
    rows.push(
      `${url}\tfcp ${Math.round(med(paints))} ms\tload ${Math.round(med(loads))} ms\t${files} files\t${Math.round(js / 1024)} KB js+css`,
    );
  }
  console.log(rows.join('\n'));
});

// Open-to-content for panes behind their own Suspense boundary (PERF-04 follow-up): ms from the trigger to the first
// frame that shows the pane, and when its chunk finished relative to the trigger (negative: it was already loaded).
// ⌘ and Ctrl both set, so the workbench keys match on any platform.
function key(k: string) {
  return `window.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', metaKey: true, ctrlKey: true }))`;
}
function cmd(id: string) {
  return `window.dispatchEvent(new CustomEvent('agentview:command', { detail: { id: '${id}' } }))`;
}
// A container counts as shown once it has a child that is not the Suspense fallback.
const content = (sel: string) => `${sel} > :not(.ui-loading)`;
const PANES: { name: string; url?: string; chunk: string; open: string; shown: string }[] = [
  {
    name: 'Terminal',
    chunk: '/Terminal-',
    open: "window.dispatchEvent(new Event('agentview:terminal'))",
    shown: '.term-tab',
  },
  {
    name: 'Explorer',
    chunk: '/Explorer-',
    open: `document.querySelector('.activitybar [data-view="explorer"]').click()`,
    shown: '[role="tree"][aria-label="Files"]',
  },
  {
    name: 'Palette',
    chunk: '/Palette-',
    open: "window.dispatchEvent(new Event('agentview:palette'))",
    shown: '[role="dialog"][aria-label="Command palette"]',
  },
  { name: 'FileSwitcher', chunk: '/FileSwitcher-', open: key('p'), shown: '[role="dialog"][aria-label="Go to file"]' },
  {
    name: 'Shortcuts',
    chunk: '/Shortcuts-',
    open: "window.dispatchEvent(new Event('agentview:shortcuts'))",
    shown: '[role="dialog"][aria-label="Keyboard shortcuts"]',
  },
  { name: 'RepoPicker', chunk: '/RepoPicker-', open: key('o'), shown: '[role="dialog"]' },
  {
    name: 'WorkPane',
    url: '/?chat=c1',
    chunk: '/WorkPane-',
    open: "window.dispatchEvent(new CustomEvent('open-work', { detail: 'work:u1' }))",
    shown: '.editor.shown .page-work',
  },
  // CodePane mounts with App and renders nothing until a file opens, so this only times when its chunk came in.
  { name: 'CodePane', chunk: '/CodePane-', open: '', shown: 'body' },
  { name: 'BrowserPane', chunk: '/BrowserPane-', open: cmd('switchEditor'), shown: content('.editor.browser.shown') },
  { name: 'McpPage', chunk: '/McpStatus-', open: cmd('page:mcp'), shown: '.page-mcp .mcp-page' },
  { name: 'Sketches', chunk: '/Sketches-', open: cmd('page:sketches'), shown: content('.page-sketches .pane-body') },
  // Frozen panes: measured and recorded only. Brief mounts with App, and AgentsPane only renders for a chat with
  // subagents, which the stub has none of.
  { name: 'Usage', chunk: '/Usage-', open: cmd('page:usage'), shown: content('.page-usage .pane-body') },
  { name: 'Settings', chunk: '/Settings-', open: cmd('page:settings'), shown: content('.page-settings .pane-body') },
];

// Runs in the page: fires the trigger, then waits frame by frame (5 s at most) for the pane to show.
function openAndTime({ open, shown, chunk }: { open: string; shown: string; chunk: string }) {
  return new Promise<{ show: number; chunk: number }>((done) => {
    const t0 = performance.now();
    new Function(open)();
    const tick = () => {
      if (document.querySelector(shown)) {
        const e = performance.getEntriesByType('resource').find((x) => x.name.includes(chunk)) as
          | PerformanceResourceTiming
          | undefined;
        done({ show: performance.now() - t0, chunk: e ? e.responseEnd - t0 : NaN });
      } else if (performance.now() - t0 > 5000) done({ show: NaN, chunk: NaN });
      else requestAnimationFrame(tick);
    };
    tick();
  });
}

test('open to content per lazy pane', async ({ page }) => {
  test.setTimeout(300_000);
  await page.route(
    (u) => u.pathname === '/api/terms',
    (r) => r.fulfill({ json: [{ id: 'k1', name: 'zsh' }] }),
  );
  // Terminal sockets connect and stay silent.
  await page.routeWebSocket(
    (u) => u.pathname === '/ws' && u.searchParams.has('term'),
    (ws) => ws.onMessage(() => undefined),
  );
  const rows: string[] = [];
  for (const p of PANES) {
    const shows: number[] = [];
    const chunks: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      await page.goto(p.url ?? '/', { waitUntil: 'networkidle' });
      await page.waitForTimeout(2000);
      const r = await page.evaluate(openAndTime, p);
      shows.push(r.show);
      chunks.push(r.chunk);
    }
    const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
    rows.push(
      `${p.name}\topen ${Math.round(med(shows))} ms\tchunk ${Math.round(med(chunks))} ms\truns ${shows.map(Math.round).join(',')}`,
    );
  }
  console.log(rows.join('\n'));
});
