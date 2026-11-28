import { expect, test, type Locator, type Page } from '@playwright/test';

// Mermaid diagrams in a reply (chat c3 in the stub): render, Source, Copy, the parse-error fallback, the wide case and the editor.

test.describe.configure({ mode: 'serial' });

let page: Page;
let phone = false;

test.beforeAll(async ({ browser }, info) => {
  phone = info.project.name === 'phone';
  page = await browser.newPage({ ...info.project.use, permissions: ['clipboard-read', 'clipboard-write'] });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?chat=c3');
  await expect(reply().getByText('The end.')).toBeVisible();
});

test.afterAll(() => page.close());

const reply = () => page.locator('.brief .tr [id="turn-ad"]');
const dias = () => reply().locator('.md-dia');
const flow = () => dias().nth(0);
const broken = () => dias().nth(1);
const wide = () => dias().nth(2);

async function inViewport(el: Locator) {
  await el.evaluate((n) => Promise.all(n.getAnimations().map((a) => a.finished)));
  const b = (await el.boundingBox())!;
  const v = page.viewportSize()!;
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(v.width);
  expect(b.y + b.height).toBeLessThanOrEqual(v.height);
}

const noSideScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('a chat without a mermaid block does not load Mermaid', async ({ browser }, info) => {
  const p = await browser.newPage(info.project.use);
  const urls: string[] = [];
  p.on('request', (r) => urls.push(r.url()));
  await p.goto('/?chat=c1');
  await expect(p.locator('.brief .tr .tr-user').filter({ hasText: 'Now run the tests' })).toBeVisible();
  await p.waitForLoadState('networkidle');
  expect(urls.filter((u) => /mermaid/i.test(u))).toEqual([]);
  await p.close();
});

for (const scheme of ['light', 'dark'] as const) {
  test(`diagrams render inside the reply column in ${scheme}`, async () => {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
    await expect(flow().locator('.md-dia-svg svg')).toBeVisible();
    await expect(flow().locator('svg')).toContainText('Check password');
    await expect(wide().locator('.md-dia-svg svg')).toBeVisible();
    expect(await noSideScroll()).toBe(true);
    const col = (await page.locator('.brief .tr .tr-rows').boundingBox())!;
    for (const d of [flow(), broken(), wide()]) {
      const b = (await d.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(col.x);
      expect(b.x + b.width).toBeLessThanOrEqual(col.x + col.width + 1);
    }
    // The wide chain scrolls inside its own box on the phone, and fits or scrolls there on desktop.
    const box = wide().locator('.md-dia-svg');
    const [sw, cw] = await box.evaluate((n) => [n.scrollWidth, n.clientWidth]);
    if (phone) expect(sw).toBeGreaterThan(cw);
    expect(await box.evaluate((n) => getComputedStyle(n).overflowX)).toBe('auto');
  });
}

test('diagrams re-render on a theme switch', async () => {
  const fill = () => flow().locator('.md-dia-svg .node rect').first().evaluate((n) => getComputedStyle(n).fill);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(fill).toBe('rgb(236, 236, 255)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(fill).toBe('rgb(31, 32, 32)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(fill).toBe('rgb(236, 236, 255)');
});

test('a broken block shows its code and the parse error, and the rest renders', async () => {
  await expect(broken().locator('pre code')).toContainText('A[Open login] -->');
  const err = broken().locator('.md-dia-err');
  await expect(err).toBeVisible();
  expect((await err.innerText()).split('\n').length).toBe(1);
  await expect(broken().getByRole('button', { name: 'Source' })).toHaveCount(0);
  await expect(reply().getByText('The end.')).toBeVisible();
});

test('Source toggles the text and Copy copies it', async () => {
  const source = flow().getByRole('button', { name: 'Source' });
  await source.click();
  await expect(flow().locator('pre code')).toContainText('A[Open login] --> B[Check password]');
  await source.click();
  await expect(flow().locator('.md-dia-svg svg')).toBeVisible();
  await flow().getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByText('Diagram copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('flowchart TD');
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the editor fits the screen and sends the edit to the composer in ${scheme}`, async () => {
    await page.emulateMedia({ colorScheme: scheme });
    await flow().scrollIntoViewIfNeeded();
    await flow().getByRole('button', { name: 'Edit' }).click();
    const ed = page.locator('.dia-ed');
    await expect(ed.locator('.dia-ed-view svg')).toBeVisible();
    await inViewport(ed);
    expect(await noSideScroll()).toBe(true);
    const src = (await ed.locator('.dia-ed-src').boundingBox())!;
    const view = (await ed.locator('.dia-ed-view').boundingBox())!;
    if (phone) expect(src.y + src.height).toBeLessThanOrEqual(view.y + 1);
    else expect(src.x + src.width).toBeLessThanOrEqual(view.x + 1);
    const send = ed.getByRole('button', { name: 'Send to chat' });
    await expect(send).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(ed).toBeHidden();

    await flow().getByRole('button', { name: 'Edit' }).click();
    await expect(send).toBeDisabled();
    const line = ed.locator('.cm-line').filter({ hasText: 'Set cookie' });
    await line.click();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type(' for an hour');
    await expect(send).toBeEnabled();
    await expect(ed.locator('.dia-ed-view svg')).toContainText('Set cookie for an hour');
    await send.click();
    await expect(ed).toBeHidden();
    const box = page.locator('.brief-input textarea');
    await expect(box).toHaveValue(/Set cookie for an hour/);
    await box.fill('');
  });
}

test('diagram.html renders one diagram full width for the phone viewer', async ({ browser }, info) => {
  const p = await browser.newPage(info.project.use);
  await p.goto('/diagram.html');
  await p.waitForFunction(() => typeof window.render === 'function');
  const src = 'flowchart TD\n  A[Parse] --> B[Validate]\n  B --> C[Save]';
  for (const dark of [false, true]) {
    await p.evaluate(([s, d]) => window.render(s, d), [src, dark] as const);
    await expect(p.locator('html')).toHaveAttribute('data-theme', dark ? 'dark' : 'light');
    await expect(p.locator('#diagram svg')).toContainText('Validate');
    const w = await p.locator('#diagram svg').evaluate((n) => [n.getBoundingClientRect().width, n.parentElement!.clientWidth]);
    expect(Math.abs(w[0] - (w[1] - 2 * 12))).toBeLessThan(2);
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await p.evaluate(() => window.render('flowchart TD\n  A --> ', false));
  await expect(p.locator('.dia-page-err')).toHaveText(/\S/);
  expect(await p.locator('.dia-page-err').innerText()).not.toContain('\n');
  await p.close();
});
