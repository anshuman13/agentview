import { expect, test, type Locator, type Page } from './test';
import { board, boardPage, boardView } from './screens';

async function box(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error('not shown');
  return b;
}

// The planning board's measured design rules (docs/design-system.md, Board): one left edge per column for the header
// label, context line, title icon and first meta item; equal card widths and gaps; meta items on one baseline; no
// text cut, titles wrap in full; nothing wider than the pane.

function measure(page: Page) {
  return page.evaluate(() => {
    const x = (el: Element | null) => (el ? Math.round(el.getBoundingClientRect().left) : null);
    return [...document.querySelectorAll('.bd-col')].map((col) => {
      const cards = [...col.querySelectorAll<HTMLElement>('.bd-card')];
      const boxes = cards.map((c) => c.getBoundingClientRect());
      return {
        label: x(col.querySelector('.sh-label .icon')),
        context: cards.map((c) => x(c.querySelector('.bd-context'))).filter((v) => v != null),
        icon: cards.map((c) => x(c.querySelector('.bd-name > .icon'))),
        meta: cards.map((c) => x(c.querySelector('.bd-meta > *'))).filter((v) => v != null),
        widths: [...new Set(boxes.map((b) => Math.round(b.width)))],
        gaps: [...new Set(boxes.slice(1).map((b, i) => Math.round(b.top - boxes[i].bottom)))],
        baselines: cards.map((c) => {
          const items = [...c.querySelectorAll('.bd-meta > *')].filter(
            (m) =>
              Math.round(m.getBoundingClientRect().top) ===
              Math.round(c.querySelector('.bd-meta > *')?.getBoundingClientRect().top ?? 0),
          );
          return new Set(
            items.map((m) => {
              const r = document.createRange();
              r.selectNodeContents(m);
              const rects = [...r.getClientRects()].filter((q) => q.width > 0);
              return Math.round(rects[rects.length - 1]?.bottom ?? 0);
            }),
          ).size;
        }),
        // No title, context line or meta item is cut, with or without an ellipsis.
        cut: cards.flatMap((c) =>
          [...c.querySelectorAll<HTMLElement>('.bd-text, .bd-context, .bd-meta-item')]
            .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
            .map((el) => el.textContent),
        ),
      };
    });
  });
}

// The pane is wider than 700px beside an open chat from about 1600 wide; below that the board shows as the List.
const WIDE = { width: 1920, height: 900 };

async function overflow(page: Page) {
  return page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    const pane = document.querySelector('.wk.bd')?.getBoundingClientRect();
    const scroll = document.querySelector('.bd-scroll')?.getBoundingClientRect();
    return { sideways: root.scrollWidth - root.clientWidth, over: (scroll?.right ?? 0) - (pane?.right ?? 0) };
  });
}

for (const width of [1440, 1100, 900]) {
  test(`beside a chat at ${width} the board is the list and fits`, async ({ page }) => {
    await boardPage(page);
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('.bd-list-sec').first()).toBeVisible();
    await expect(page.locator('.bd-col')).toHaveCount(0);
    const o = await overflow(page);
    expect(o.sideways).toBeLessThanOrEqual(0);
    expect(o.over).toBeLessThanOrEqual(0);
  });
}

for (const width of [1920, 1600]) {
  test.describe(`board ${width}`, () => {
    test.use({ viewport: WIDE });

    test('columns line up and nothing overflows', async ({ page }) => {
      // The Lists nav shows only in a wide window; the board opens there, then the window narrows.
      await boardPage(page);
      await page.setViewportSize({ width, height: 900 });
      await expect(page.locator('.bd-meta').first()).toBeVisible();
      for (const col of await measure(page)) {
        const xs = [col.label, ...col.context, ...col.icon, ...col.meta];
        expect(new Set(xs).size, JSON.stringify(col)).toBe(1);
        expect(col.widths.length).toBeLessThanOrEqual(1);
        expect(col.gaps.length).toBeLessThanOrEqual(1);
        expect(col.baselines.every((n) => n <= 1)).toBe(true);
        expect(col.cut).toEqual([]);
      }
      // The long title wraps past two lines and shows all of it.
      const title = page.locator('[data-card="c3"] .bd-text');
      await expect(title).toContainText('with progress');
      const lines = await title.evaluate((el) =>
        Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)),
      );
      expect(lines).toBeGreaterThan(2);
      await expect(page.locator('.bd-col').first()).toBeVisible();
      const page_ = await overflow(page);
      expect(page_.sideways).toBeLessThanOrEqual(0);
      expect(page_.over).toBeLessThanOrEqual(0);
    });
  });
}

test.describe('board keyboard', () => {
  test.use({ viewport: WIDE });

  test('arrows move focus, Alt with an arrow moves the card and says where', async ({ page }) => {
    await boardPage(page);
    const first = page.locator('[data-card="c1"]');
    await first.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('[data-card="c2"]')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-card="c3"]')).toBeFocused();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(page.getByText('Moved to Building, 4 of 2')).toBeVisible();
    await expect(page.locator('.bd-col[aria-label="Building"] [data-card="c3"]')).toBeFocused();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menuitem', { name: 'Move to' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-card="c3"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Card' })).toBeVisible();
  });

  test('a card dragged to another column lands there', async ({ page }) => {
    await boardPage(page);
    const from = await box(page.locator('[data-card="c2"]'));
    const to = await box(page.locator('.bd-col[aria-label="Planned"] .bd-cards'));
    await page.mouse.move(from.x + 20, from.y + 10);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + 30, { steps: 4 });
    await page.mouse.move(to.x + 40, to.y + 120, { steps: 8 });
    await expect(page.locator('.bd-ghost')).toBeVisible();
    await page.mouse.up();
    await expect(page.locator('.bd-col[aria-label="Planned"] [data-card="c2"]')).toBeVisible();
  });
});

test.describe('board layouts', () => {
  test.use({ viewport: WIDE });

  // Rows by repo: every lane's columns sit under their header, at the same left edge and width.
  test('lanes line up with the column headers', async ({ page }) => {
    await boardPage(page, [...board, boardView({ rows: 'repo' })]);
    await expect(page.locator('.bd-lane').first()).toBeVisible();
    const cols = await page.evaluate(() => {
      const edges = (sel: string) =>
        [...document.querySelectorAll(sel)].map((el) => {
          const r = el.getBoundingClientRect();
          return `${Math.round(r.left)}:${Math.round(r.width)}`;
        });
      return {
        heads: edges('.bd-heads > .bd-head-col'),
        lanes: [...document.querySelectorAll('.bd-lane')].map((_, i) =>
          edges(`.bd-lane:nth-of-type(${i + 1}) .bd-lane-col`),
        ),
      };
    });
    expect(cols.lanes.length).toBe(4);
    for (const lane of cols.lanes) expect(lane).toEqual(cols.heads);
    await expect(page.locator('.bd-lane').filter({ hasText: 'search' }).locator('[data-card="c4"]')).toBeVisible();
  });

  // The List layout: a section per column, a row per card, and the row menu on Shift+F10.
  test('list shows a row per card', async ({ page }) => {
    await boardPage(page, [...board, boardView({ layout: 'list' })]);
    await expect(page.locator('.bd-list-sec')).toHaveCount(5);
    await expect(page.locator('.bd-row')).toHaveCount(8);
    await page.locator('[data-card="c1"]').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('[data-card="c2"]')).toBeFocused();
  });

  // The Display menu saves the layout in the view: List swaps the columns for sections.
  test('display switches to the list', async ({ page }) => {
    await boardPage(page);
    await page.getByRole('button', { name: 'Display' }).click();
    await page.getByRole('dialog', { name: 'Display' }).getByRole('radio', { name: 'List' }).click();
    await expect(page.locator('.bd-list-sec').first()).toBeVisible();
    await expect(page.locator('.bd-col')).toHaveCount(0);
  });
});

test.describe('board links', () => {
  test.use({ viewport: WIDE });

  // c1 links the live chat s1, whose pull request is #6.
  test('a card shows the pull request of its linked chat', async ({ page }) => {
    await boardPage(page);
    await expect(page.locator('[data-card="c1"] .bd-pr')).toHaveText(/#6/);
    await expect(page.locator('[data-card="c2"] .bd-pr')).toHaveCount(0);
  });

  test('the card sheet lists the linked chats and adds one', async ({ page }) => {
    await boardPage(page);
    await page.locator('[data-card="c1"]').click();
    const sheet = page.getByRole('dialog', { name: 'Card' });
    await expect(sheet.getByText('Fix the login bug')).toBeVisible();
    await sheet.getByRole('button', { name: 'Add chat' }).click();
    await expect(page.getByRole('dialog', { name: 'Add chat' })).toBeVisible();
  });

  test('Add to card in a chat menu links the chat', async ({ page }) => {
    await boardPage(page);
    await page.locator('.activitybar [data-view="chats"]').click();
    await page.locator('.chat-row').filter({ hasText: 'Detached checkout' }).first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Add to card…' }).click();
    await page.getByRole('dialog', { name: 'Add to card' }).getByText('Print styles').click();
    await expect(page.getByText('Added to Print styles')).toBeVisible();
  });
});
