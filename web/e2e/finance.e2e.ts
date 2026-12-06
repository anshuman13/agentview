import { expect, test, type Browser, type BrowserContextOptions, type Locator, type Page } from './test';

// Finance page layout against the stub's /api/finance: two accounts, one with a failed sync, weekly values and a holding without a NOK value,
// plus the stub's market (seven watchlist symbols), Markets, stock and instrument pages, search hits and the opened list.

test.describe.configure({ mode: 'serial' });

let page: Page;

// The portfolio starts hidden on a new browser; these shots show it.
async function shownPage(browser: Browser, use: BrowserContextOptions) {
  const p = await browser.newPage(use);
  await p.addInitScript(() => localStorage.setItem('av.finance.portfolio', 'shown'));
  return p;
}

test.beforeAll(async ({ browser }, info) => {
  page = await shownPage(browser, info.project.use);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?page=finance&view=portfolio');
  await expect(page.locator('.fn-total')).toBeVisible();
});

test.afterAll(() => page.close());

const box = async (el: Locator) => (await el.boundingBox())!;

// The element lies inside the page's content column (the header's width) horizontally.
async function inPage(el: Locator) {
  const p = await box(page.locator('.fn-head'));
  const b = await box(el);
  expect(b.x).toBeGreaterThanOrEqual(p.x - 1);
  expect(b.x + b.width).toBeLessThanOrEqual(p.x + p.width + 1);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`finance fits the screen in ${scheme}`, async () => {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const v = page.viewportSize()!;
    const p = await box(page.locator('.fn-page'));
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x + p.width).toBeLessThanOrEqual(v.width);
    for (const sel of ['.fn-views', '.fn-account .lr-icon', '.fn-chart', '.fn-error .codicon', '.fn-portfolio', '.fn-bars', '.fn-stats', '.fn-sub-head .fn-ranges']) await inPage(page.locator(sel).first());
    // One left edge: the page title, the view control, section headers, row icons and the sync error share it, and the
    // error stays on one line.
    const edge = (await box(page.locator('.fn-head'))).x;
    for (const sel of ['.page-finance .page-hero h1', '.fn-views', '.fn-page .sh-label', '.fn-account .lr-icon', '.fn-error .codicon']) {
      expect(Math.abs((await box(page.locator(sel).first())).x - edge), sel).toBeLessThanOrEqual(1);
    }
    expect((await box(page.locator('.fn-error'))).height).toBe(28);
    await expect(page.getByRole('radio', { name: 'Portfolio' })).toBeChecked();
    for (const ctl of await page.locator('.fn-filters :is(input, select, button)').all()) await inPage(ctl);
    // Wide tables scroll inside their wrapper, never the page.
    for (const wrap of await page.locator('.fn-table-wrap').all()) await inPage(wrap);
    // The menu button sits on the page title row, at the right edge of the content column.
    const top = await box(page.locator('.page-finance .page-hero'));
    const more = await box(page.locator('.fn-acts').getByRole('button', { name: 'More' }));
    expect(more.y + more.height).toBeLessThanOrEqual(top.y + top.height + 1);
    const col = await box(page.locator('.fn-head'));
    expect(Math.abs(more.x + more.width - (col.x + col.width))).toBeLessThanOrEqual(2);
    // Each share list has an allocation bar with one segment and one swatch per row, in the chart colors.
    for (const split of await page.locator('.fn-split').all()) {
      await inPage(split.locator('.fn-bar'));
      const rows = await split.locator('.fn-share').count();
      await expect(split.locator('.fn-bar > span')).toHaveCount(rows);
      await expect(split.locator('.fn-swatch')).toHaveCount(rows);
      const seg = await split.locator('.fn-bar > span').first().evaluate((n) => getComputedStyle(n).backgroundColor);
      expect(seg).not.toBe('rgba(0, 0, 0, 0)');
      await expect(split.locator('.fn-swatch').first()).toHaveCSS('background-color', seg);
    }
    // Value chips (view and range) and every portfolio stat stay inside the page.
    for (const chip of await page.locator('.fn-ranges [role=radio]').all()) await inPage(chip);
    for (const stat of await page.locator('.fn-stat').all()) await inPage(stat);
    // MSFT and others are held without a synced buy, so Realised says the older trades are missing.
    await expect(page.locator('.fn-portfolio .fn-gap')).toContainText('are not in the IB sync');
    // The chart axis labels stay beside the plot.
    for (const el of await page.locator('.fn-plot').all()) {
      const plot = await box(el);
      expect(plot.x + plot.width).toBeLessThanOrEqual(p.x + p.width + 1);
    }
  });
}

test('the More menu opens inside the viewport', async () => {
  await page.locator('.fn-acts').getByRole('button', { name: 'More' }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await menu.evaluate((n) => Promise.all(n.getAnimations().map((a) => a.finished)));
  const m = await box(menu);
  const v = page.viewportSize()!;
  expect(m.x).toBeGreaterThanOrEqual(0);
  expect(m.x + m.width).toBeLessThanOrEqual(v.width);
  expect(m.y + m.height).toBeLessThanOrEqual(v.height);
  await expect(menu.getByRole('menuitem', { name: 'Sync now' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

// Every element lies inside the page column (the screens have no header row to measure).
async function inColumn(p: Page, sels: string[]) {
  const col = await box(p.locator('.fn-page'));
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const sel of sels) {
    const els = await p.locator(sel).all();
    expect(els.length, sel).toBeGreaterThan(0);
    for (const el of els) {
      const b = await box(el);
      expect(b.x, sel).toBeGreaterThanOrEqual(col.x - 1);
      expect(b.x + b.width, sel).toBeLessThanOrEqual(col.x + col.width + 1);
    }
  }
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the watchlist screen fits in ${scheme}`, async ({ browser }, info) => {
    const p = await shownPage(browser, info.project.use);
    await p.emulateMedia({ colorScheme: scheme });
    await p.goto('/?page=finance&view=watchlist');
    await expect(p.locator('.fn-watch-screen .fn-watch tbody tr')).toHaveCount(7);
    await inColumn(p, ['.fn-views', '.fn-watch-add', '.fn-table-wrap']);
    // The newest watchlist quote time sits under the Watchlist header.
    await expect(p.locator('.fn-asof')).toHaveText(/^Quotes as of .+, (open|after hours|closed)$/);
    // A 3-month sparkline per row, and holdings cannot be removed.
    await expect(p.locator('.fn-watch svg.fn-spark')).toHaveCount(7);
    await expect(p.getByRole('button', { name: 'Held in your portfolio' })).toHaveCount(2);
    await expect(p.getByRole('button', { name: 'Held in your portfolio' }).first()).toBeDisabled();
    // Sorting by day change puts NVDA first.
    await p.locator('.fn-sort', { hasText: 'Day' }).click();
    await expect(p.locator('.fn-watch tbody tr').first().locator('.fn-inst-name')).toHaveText('NVDA');
    // The add sheet lists the stub's hits, the one already watched disabled, inside the viewport.
    await p.locator('.fn-watch-add').click();
    await p.locator('.fn-search input').fill('a');
    await p.locator('.fn-search input').press('Enter');
    await expect(p.locator('.fn-hits')).toContainText('AMD');
    await expect(p.locator('.fn-hits')).toContainText('On watchlist');
    const v = p.viewportSize()!;
    for (const el of await p.locator('.fn-hits > *').all()) {
      const b = await box(el);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(v.width);
    }
    await p.close();
  });

  test(`Markets is the default view in ${scheme}`, async ({ browser }, info) => {
    const p = await shownPage(browser, info.project.use);
    await p.emulateMedia({ colorScheme: scheme });
    await p.goto('/?page=finance');
    await expect(p.getByRole('radio', { name: 'Markets' })).toBeChecked();
    await inColumn(p, ['.fn-views', '.fn-macro', '.fn-table-wrap']);
    // The macro strip has its 8 tiles; an index IB has no contract for shows as unavailable without numbers.
    await expect(p.locator('.fn-macro-tile')).toHaveCount(8);
    await expect(p.locator('.fn-indexes').getByText('No data from IB')).toHaveCount(1);
    await expect(p.locator('.fn-indexes .fn-spark path').first()).toBeAttached();
    // The biggest companies show as a heatmap with its legend; companies without a market cap are counted under it.
    await expect(p.locator('.fn-heat-ticks > span')).toHaveCount(5);
    await expect(p.locator('.fn-tile').first()).toBeVisible();
    await expect(p.locator('.fn-heat').getByText(/not sized/)).toBeVisible();
    // Movers list 5 gainers and 5 losers; the 11 sector bars switch range with the chips.
    await expect(p.locator('.fn-movers-col')).toHaveCount(2);
    await expect(p.locator('.fn-movers-col').first().locator('tr')).toHaveCount(5);
    await expect(p.locator('.fn-sector')).toHaveCount(11);
    await p.getByRole('radio', { name: '1M' }).click();
    await expect(p.getByRole('radio', { name: '1M' })).toBeChecked();
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await p.getByRole('radio', { name: 'Table' }).click();
    await expect(p.locator('.fn-companies tbody tr')).toHaveCount(40);
    await expect(p.locator('.fn-tile')).toHaveCount(0);
    await expect(p.locator('.fn-total')).toHaveCount(0);
    // VIX opens its instrument page: the term structure with one tenor per point above the price chart and key numbers.
    await p.locator('.fn-macro-tile', { hasText: 'VIX' }).click();
    await expect(p.locator('.fn-stock .fn-plot')).toHaveCount(2);
    await expect(p.locator('.fn-tenor')).toHaveCount(4);
    await expect(p.locator('.fn-curve .fn-dot')).toHaveCount(4);
    await expect(p.locator('.fn-stock .fn-stat')).toHaveCount(8);
    await expect(p.locator('.fn-options')).toHaveCount(0);
    await inColumn(p, ['.fn-stock .fn-watch-top', '.fn-tenors', '.fn-curve', '.fn-stock .fn-ranges', '.fn-stock .fn-stat']);
    await p.locator('.fn-stock').getByRole('button', { name: 'Back' }).click();
    await expect(p.getByRole('radio', { name: 'Markets' })).toBeChecked();
    // A stock opened from the Watchlist view returns to it on Back.
    await p.getByRole('radio', { name: 'Watchlist' }).click();
    await p.locator('.fn-watch .fn-open').first().click();
    await expect(p.locator('.fn-stock')).toBeVisible();
    await p.locator('.fn-stock').getByRole('button', { name: 'Back' }).click();
    await expect(p.getByRole('radio', { name: 'Watchlist' })).toBeChecked();
    await p.close();
  });

  test(`a hidden portfolio shows no values in ${scheme}`, async ({ browser }, info) => {
    const p = await browser.newPage(info.project.use);
    await p.emulateMedia({ colorScheme: scheme });
    await p.goto('/?page=finance&view=portfolio');
    await expect(p.getByText('Portfolio hidden')).toBeVisible();
    for (const sel of ['.fn-total', '.fn-portfolio', '.fn-bars', '.fn-stats', '.fn-table-wrap']) await expect(p.locator(sel), sel).toHaveCount(0);
    await inColumn(p, ['.fn-views', '.fn-acts']);
    await p.locator('.fn-acts').getByRole('button', { name: 'Show portfolio' }).click();
    await expect(p.locator('.fn-total')).toBeVisible();
    await expect(p.getByText('Portfolio hidden')).toHaveCount(0);
    await p.close();
  });

  test(`an index page on Log 10Y fits in ${scheme}`, async ({ browser }, info) => {
    const p = await shownPage(browser, info.project.use);
    await p.emulateMedia({ colorScheme: scheme });
    await p.goto('/?page=finance&symbol=SPX.CBOE');
    await expect(p.locator('.fn-stock .fn-plot')).toBeVisible();
    await p.locator('.fn-stock .fn-ranges').getByRole('radio', { name: '10Y' }).click();
    await p.locator('.fn-scale').getByRole('radio', { name: 'Log' }).click();
    await expect(p.getByRole('img', { name: 'SPX closes, 10Y, log scale' })).toBeAttached();
    await expect(p.locator('.fn-stock')).toContainText('History from');
    await expect(p.locator('.fn-stock .fn-stat')).toHaveCount(8);
    await expect(p.locator('.fn-tenors')).toHaveCount(0);
    await inColumn(p, ['.fn-stock .fn-watch-top', '.fn-stock .fn-ranges [role=radio]', '.fn-scale', '.fn-stock .fn-chart', '.fn-stock .fn-plot', '.fn-stock .fn-stat']);
    await p.close();
  });

  test(`a searched stock opens with Add to watchlist in ${scheme}`, async ({ browser }, info) => {
    const p = await shownPage(browser, info.project.use);
    await p.emulateMedia({ colorScheme: scheme });
    await p.goto('/?page=finance');
    await p.locator('.fn-acts').getByRole('button', { name: 'Search' }).click();
    // The last opened instruments sit under the box until a search runs.
    await expect(p.locator('.fn-opened')).toContainText('ROG.EBS');
    await p.locator('.fn-search input').fill('amd');
    await p.locator('.fn-search input').press('Enter');
    await expect(p.locator('.fn-hits')).toContainText('Advanced Micro Devices Inc');
    await expect(p.locator('.fn-opened')).toHaveCount(0);
    const v = p.viewportSize()!;
    for (const el of await p.locator('.fn-hits > *').all()) {
      const b = await box(el);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(v.width);
    }
    await p.locator('.fn-hits').getByText('Advanced Micro Devices Inc').click();
    await expect(p.locator('.fn-stock .fn-plot')).toBeVisible();
    await expect(p.locator('.fn-stock').getByRole('button', { name: 'Add to watchlist' })).toBeVisible();
    await inColumn(p, ['.fn-stock .fn-watch-top', '.fn-stock .fn-ranges [role=radio]', '.fn-stock .fn-chart', '.fn-stock .fn-stat']);
    await p.close();
  });

  test(`the stock page fits in ${scheme}`, async ({ browser }, info) => {
    const p = await shownPage(browser, info.project.use);
    await p.emulateMedia({ colorScheme: scheme });
    await p.goto('/?page=finance&symbol=AAPL');
    await expect(p.locator('.fn-stock .fn-plot')).toBeVisible();
    await inColumn(p, ['.fn-stock .fn-watch-top', '.fn-stock .fn-ranges [role=radio]', '.fn-stock .fn-chart', '.fn-stock .fn-stat', '.fn-earnings', '.fn-options .fn-table-wrap']);
    // The options snapshot has six rows (bid to break-even) for the call and the put; the earnings preview shows.
    await expect(p.locator('.fn-options tbody tr')).toHaveCount(6);
    await expect(p.locator('.fn-options thead')).toContainText('Put');
    await expect(p.locator('.fn-insight')).toContainText('Preview');
    await expect(p.locator('.fn-stock')).toContainText('after hours');
    await expect(p.locator('.fn-stock .fn-gap')).toHaveCount(0);
    for (const el of await p.locator('.fn-stock .fn-plot').all()) {
      const b = await box(el);
      expect(b.x + b.width).toBeLessThanOrEqual(p.viewportSize()!.width);
    }
    // MSFT is held with no buy in the transactions: the chart says trades before the first synced one are missing.
    await p.goto('/?page=finance&symbol=MSFT');
    const gap = p.locator('.fn-stock .fn-chart .fn-gap');
    await expect(gap).toContainText('are not in the IB sync');
    const g = await box(gap);
    expect(g.x + g.width).toBeLessThanOrEqual(p.viewportSize()!.width);
    await p.close();
  });
}

// My finances against the stub's made-up /api/finance/personal: 14 payslips, two cash accounts, mortgage, budget, pension and weekly net worth.
for (const scheme of ['light', 'dark'] as const) {
  test(`My finances fits in ${scheme}`, async ({ browser }, info) => {
    const p = await shownPage(browser, info.project.use);
    await p.emulateMedia({ colorScheme: scheme });
    await p.goto('/?page=finance&view=personal');
    await expect(p.getByRole('radio', { name: 'My finances' })).toBeChecked();
    await expect(p.locator('.fn-personal')).toBeVisible();
    for (const label of ['Income', 'Cash', 'Mortgage', 'Budget', 'Pension', 'Net worth']) await expect(p.locator('.fn-personal').getByText(label, { exact: true }).first()).toBeVisible();
    await expect(p.locator('.fn-pairs .fn-bars-row')).toHaveCount(12);
    await inColumn(p, ['.fn-views', '.fn-personal .fn-stat', '.fn-personal .fn-table-wrap', '.fn-pairs', '.fn-personal .fn-chart', '.fn-personal .fn-ranges [role=radio]']);
    for (const el of await p.locator('.fn-personal .fn-plot').all()) {
      const b = await box(el);
      expect(b.x + b.width).toBeLessThanOrEqual(p.viewportSize()!.width);
    }
    await p.screenshot({ path: info.outputPath(`personal-${scheme}.png`), fullPage: true });
    // The mortgage sheet opens inside the viewport with its fields filled in.
    await p.getByRole('button', { name: 'Edit mortgage' }).click();
    const sheet = p.getByRole('dialog', { name: /mortgage/i });
    await expect(sheet).toBeVisible();
    await sheet.evaluate((n) => Promise.all(n.getAnimations({ subtree: true }).map((a) => a.finished)));
    const v = p.viewportSize()!;
    for (const el of await sheet.locator('input, button').all()) {
      const b = await box(el);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(v.width);
    }
    await expect(sheet.locator('input').first()).not.toHaveValue('');
    await p.screenshot({ path: info.outputPath(`personal-sheet-${scheme}.png`) });
    await p.close();
  });

  test(`hidden My finances requests and shows nothing in ${scheme}`, async ({ browser }, info) => {
    const p = await browser.newPage(info.project.use);
    const asked: string[] = [];
    p.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/finance/personal')) asked.push(r.url()); });
    await p.emulateMedia({ colorScheme: scheme });
    await p.goto('/?page=finance&view=personal');
    await expect(p.getByText('My finances hidden')).toBeVisible();
    await expect(p.locator('.fn-personal')).toHaveCount(0);
    await expect(p.locator('.fn-stat')).toHaveCount(0);
    await inColumn(p, ['.fn-views', '.fn-acts']);
    await p.screenshot({ path: info.outputPath(`personal-hidden-${scheme}.png`) });
    expect(asked).toEqual([]);
    await p.getByRole('button', { name: 'Show', exact: true }).click();
    await expect(p.locator('.fn-personal')).toBeVisible();
    expect(asked.length).toBeGreaterThan(0);
    await p.close();
  });
}
