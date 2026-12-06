import { expect, test, type Locator, type Page } from './test';
import { board, boardPage, boardView, wiki } from './screens';

async function box(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error('not shown');
  return b;
}

// The board's Detail check screenshots, light and dark at three widths. Only with BOARD_SHOTS set (a folder outside
// the repo); a normal e2e run skips them.
const OUT = process.env.BOARD_SHOTS;

const states: Record<string, (page: Page) => Promise<void>> = {
  empty: (page) => boardPage(page, wiki),
  full: async (page) => {
    await boardPage(page);
  },
  hover: async (page) => {
    await boardPage(page);
    await page.locator('[data-card="c4"]').hover();
  },
  focus: async (page) => {
    await boardPage(page);
    await page.locator('[data-card="c1"]').focus();
    await page.keyboard.press('ArrowDown');
  },
  menu: async (page) => {
    await boardPage(page);
    await page.locator('[data-card="c1"]').focus();
    await page.keyboard.press('Shift+F10');
  },
  sheet: async (page) => {
    await boardPage(page);
    await page.locator('[data-card="c1"]').click();
    await expect(page.getByRole('dialog', { name: 'Card' })).toBeVisible();
  },
  list: (page) => boardPage(page, [...board, boardView({ layout: 'list' })]),
  lanes: (page) => boardPage(page, [...board, boardView({ rows: 'repo' })]),
  display: async (page) => {
    await boardPage(page);
    await page.getByRole('button', { name: 'Display' }).click();
  },
  drag: async (page) => {
    await boardPage(page);
    const from = await box(page.locator('[data-card="c2"]'));
    const to = await box(page.locator('[data-card="c5"]'));
    await page.mouse.move(from.x + 20, from.y + 10);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + 30, { steps: 4 });
    await page.mouse.move(to.x + 40, to.y + 8, { steps: 8 });
  },
};

for (const width of [1920, 1440, 1100, 900]) {
  for (const theme of ['dark', 'light']) {
    test.describe(`board shots ${width} ${theme}`, () => {
      test.skip(!OUT, 'BOARD_SHOTS is not set');
      test.use({ viewport: { width: Math.max(width, 1440), height: 900 } });
      for (const [name, open] of Object.entries(states)) {
        test(name, async ({ page }) => {
          await open(page);
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
          await page.waitForTimeout(150);
          await page.screenshot({ path: `${OUT}/${name}-${width}-${theme}.png` });
        });
      }
    });
  }
}
