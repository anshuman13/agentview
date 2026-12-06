import { expect, test, type Locator, type Page } from './test';
import { codexList, row, screens, tasks, wiki } from './screens';

// The page beside the sidebar and a chat in a narrow window (docs/design/layout.md, Min sizes): the chat shrinks to its
// minimum first, then the sidebar, and the sidebar folds when the page would drop under --page-min. The saved widths
// come back on a wide window and after a reload, and no title is cut without an ellipsis.

const longTitle =
  'Find out why the nightly export to the warehouse drops rows when a store changes its opening hours on a holiday';
const undated = [...wiki, row('items', 'tU', { title: longTitle, text: '', status: 'open', at: null })];

const open: Record<string, (page: Page) => Promise<void>> = {
  overview: async (page) => {
    await codexList(page, 'today', undated);
    await expect(page.locator('.ov-task')).toBeVisible();
  },
  tasks: async (page) => {
    await codexList(page, 'Tasks', [...undated, ...tasks]);
    await expect(page.locator('.as-editor .lr').filter({ hasText: 'nightly export' }).first()).toBeVisible();
  },
  finance: screens.finance,
};

const widthOf = async (l: Locator) => (await l.boundingBox())?.width ?? 0;

function widths(page: Page) {
  return page.evaluate(() => {
    const w = (sel: string) => {
      const el = document.querySelector(sel);
      if (!el || getComputedStyle(el).display === 'none') return 0;
      return Math.round(el.getBoundingClientRect().width);
    };
    return {
      side: w('.workbench > .body > .sidebar'),
      chat: w('.body > .main:not(.beside)'),
      page: w('.editor-group'),
    };
  });
}

// Text cut at a box's edge: the box must end in an ellipsis, and no inline-block child (a button) may run past it,
// since an ellipsis cannot cut inside one and its text is clipped mid-letter instead.
function clipped(page: Page) {
  return page.evaluate(() => {
    const cutBox = (el: HTMLElement) => {
      const s = getComputedStyle(el);
      const clips = s.overflowX === 'hidden' || s.overflowX === 'clip';
      return (
        el.getBoundingClientRect().width >= 2 &&
        !!el.textContent?.trim() &&
        clips &&
        el.scrollWidth > el.clientWidth + 1
      );
    };
    const bad = (el: HTMLElement) => {
      const right = el.getBoundingClientRect().right;
      const atomic = [...el.children].some(
        (k) => getComputedStyle(k).display !== 'inline' && k.getBoundingClientRect().right > right + 1,
      );
      return getComputedStyle(el).textOverflow !== 'ellipsis' || atomic;
    };
    return [...document.querySelectorAll<HTMLElement>('.pane :is(.lr-label, .lr-label *, .ph-title, .sh-label)')]
      .filter((el) => cutBox(el) && bad(el))
      .map((el) => `${el.className || el.tagName} "${el.textContent?.trim().slice(0, 30)}"`);
  });
}

for (const [name, show] of Object.entries(open)) {
  test.describe(`${name} beside the sidebar and chat`, () => {
    test.use({ viewport: { width: 1100, height: 760 } });
    test('narrows, folds the sidebar and comes back', async ({ page }) => {
      await show(page);
      await expect.poll(() => widths(page)).toEqual({ side: 252, chat: 360, page: 1100 - 48 - 252 - 360 });
      expect(await clipped(page)).toEqual([]);

      await page.setViewportSize({ width: 900, height: 760 });
      await expect.poll(() => widths(page)).toEqual({ side: 0, chat: 360, page: 900 - 48 - 360 });
      expect(await clipped(page)).toEqual([]);

      await page.setViewportSize({ width: 1440, height: 900 });
      await expect.poll(() => widths(page)).toEqual({ side: 300, chat: 480, page: 1440 - 48 - 300 - 480 });
      await show(page);
      await expect.poll(() => widths(page)).toEqual({ side: 300, chat: 480, page: 1440 - 48 - 300 - 480 });
    });
  });
}

test.describe('Up next in a narrow window', () => {
  test.use({ viewport: { width: 1100, height: 760 } });
  test('a long undated title ends in an ellipsis and keeps its full text', async ({ page }) => {
    await open.overview(page);
    const task = page.locator('.ov-task');
    const title = task.getByRole('button', { name: longTitle });
    await expect(title).toBeVisible();
    const cut = await title.evaluate((el) => ({
      cut: el.scrollWidth > el.clientWidth,
      ellipsis: getComputedStyle(el).textOverflow,
      right: el.getBoundingClientRect().right,
      label: el.closest('.lr-label')?.getBoundingClientRect().right ?? 0,
    }));
    expect(cut).toMatchObject({ cut: true, ellipsis: 'ellipsis' });
    expect(cut.right).toBeLessThanOrEqual(cut.label + 0.5);
    // "No date" gives way first; the action slot stays in the row.
    const desc = await task
      .locator('.lr-desc')
      .evaluate((el) => el.clientWidth - parseFloat(getComputedStyle(el).paddingLeft));
    expect(desc).toBeLessThan(1);
    await task.hover();
    await expect(task.getByRole('button', { name: 'Do today' })).toBeInViewport({ ratio: 1 });
    await title.hover();
    await expect(page.getByRole('tooltip').filter({ hasText: longTitle })).toBeVisible();
  });
});

// At 900 with the sidebar opened again by hand the page is under --page-min and the search shrinks to its narrowest.
for (const [width, compact] of [
  [1100, false],
  [900, false],
  [900, true],
] as const) {
  test.describe(`Search in the Overview header at ${width}${compact ? ' with the sidebar open' : ''}`, () => {
    test.use({ viewport: { width, height: 760 } });
    test('the header search takes focus, expands and opens results', async ({ page }) => {
      await codexList(page, 'today');
      const field = page.locator('.codex-head .hs-field');
      if (compact) {
        await page.locator('.activitybar [data-view="assistant"]').click();
        await expect(page.locator('.workbench > .body > .sidebar')).toBeVisible();
        await expect.poll(() => widthOf(field)).toBeLessThan(80);
      }
      const before = await widthOf(field);
      await field.click();
      const box = page.getByRole('searchbox', { name: 'Search everything' });
      await expect(box).toBeFocused();
      await box.pressSequentially('ship');
      await expect.poll(() => widthOf(field)).toBeGreaterThan(Math.max(before, 160));
      await expect(page.locator('.hs-layer .sr-hits .lr').first()).toBeVisible();
      expect(await clipped(page)).toEqual([]);
    });
  });
}

test.describe('dragging in a narrow window', () => {
  test.use({ viewport: { width: 900, height: 760 } });
  test('never saves a width under a minimum', async ({ page }) => {
    await open.finance(page);
    const sash = page.locator('.body > .sash:not(.side-sash)');
    const x = (await sash.boundingBox())?.x ?? 0;
    await page.mouse.move(x + 2, 300);
    await page.mouse.down();
    await page.mouse.move(890, 300, { steps: 4 });
    await page.mouse.up();
    expect(Number(await page.evaluate(() => localStorage.getItem('agentview.chatW')))).toBeGreaterThanOrEqual(360);
    expect((await widths(page)).chat).toBe(360);
  });
});
