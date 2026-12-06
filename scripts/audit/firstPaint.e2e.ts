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
