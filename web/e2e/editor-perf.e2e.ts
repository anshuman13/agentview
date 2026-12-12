import { expect, test } from './test';
import { openExplorer } from './screens';
import { readFileSync } from 'node:fs';

// Keypress-to-paint in the repo's largest TS file, every default editor feature on plus the minimap, live tsserver.
// Each keydown is timed from a capture listener to a timeout after the next frame. A plain textarea measures 16 ms
// (one frame); before .cd-editor contained its layout the editor's median was 19 ms.
const BIG = readFileSync(new URL('../src/design/docs.ts', import.meta.url), 'utf8');
const BUDGET_MS = 16;

type Timed = { lat: number[] };
const percentile = (xs: number[], p: number) =>
  [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))] ?? 0;

test.use({ viewport: { width: 1920, height: 1080 } });

test('typing in a large TS file paints within a frame at the median', async ({ page }) => {
  test.setTimeout(60_000);
  await page.context().addCookies([{ name: 'av-ts', value: '1', domain: 'localhost', path: '/' }]);
  await page.addInitScript(() => {
    localStorage.setItem('agentview.minimap', 'true');
    const w = window as unknown as Timed;
    w.lat = [];
    window.addEventListener(
      'keydown',
      () => {
        const t = performance.now();
        requestAnimationFrame(() => setTimeout(() => w.lat.push(performance.now() - t)));
      },
      true,
    );
  });
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: BIG, mtime: 1 } }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(page.locator('.cd-minimap')).toBeVisible();
  await expect(content.locator('.cm-lintRange-error').first()).toBeVisible({ timeout: 30_000 });
  await content.locator('.cm-line').nth(20).click();

  const count = () => page.evaluate(() => (window as unknown as Timed).lat.length);
  const press = async (key: string) => {
    const n = await count();
    await page.keyboard.press(key);
    await page.waitForFunction((n) => (window as unknown as Timed).lat.length > n, n, { polling: 50 });
    expect(await count()).toBe(n + 1);
  };
  await press('End');
  await press('Enter');
  const text = 'const total = [1, 2].map((n) => n * 2); '.repeat(5).slice(0, 200);
  for (const ch of text) await press(ch === ' ' ? 'Space' : ch);
  await press('Escape');
  for (let i = 0; i < 50; i++) await press('Enter');
  const all = await page.evaluate(() => (window as unknown as Timed).lat);
  const typed = all.slice(2, 2 + text.length);
  const enters = all.slice(-50);
  const line = (name: string, xs: number[]) =>
    `${name} median ${percentile(xs, 0.5)} ms, p95 ${percentile(xs, 0.95)} ms`;
  console.log(`${line('typed', typed)}; ${line('Enter', enters)}`);
  expect(percentile(typed, 0.5)).toBeLessThanOrEqual(BUDGET_MS);
  expect(percentile(enters, 0.5)).toBeLessThanOrEqual(BUDGET_MS);
});
