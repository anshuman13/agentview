import { expect, test, type Page } from './test';
import { codexList, row, screens, tasks, wiki } from './screens';

// Every design screen at three window sizes, in Chrome and WebKit: no text cropped vertically, list rows at their row
// token, no overlapping siblings in a row and no horizontal page scroll.
const sizes = [
  { width: 1024, height: 700 },
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
];

function problems(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    const name = (el: Element) => {
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
      const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${text}"`;
    };
    const shown = (el: Element) => {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      const s = getComputedStyle(el);
      return s.visibility !== 'hidden' && s.display !== 'contents' && Number(s.opacity) > 0;
    };

    const root = document.scrollingElement ?? document.documentElement;
    if (root.scrollWidth > root.clientWidth + 1) out.push(`page scrolls sideways: ${root.scrollWidth} > ${root.clientWidth}`);

    // Text whose line box runs past the top or bottom of the nearest box that clips it, when that box does not scroll.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || seen.has(el) || !node.textContent?.trim() || !shown(el)) continue;
      seen.add(el);
      let clip: Element | null = el;
      while (clip && clip !== document.body && getComputedStyle(clip).overflowY === 'visible') clip = clip.parentElement;
      if (!clip || clip === document.body || !shown(clip)) continue;
      const oy = getComputedStyle(clip).overflowY;
      if (oy === 'auto' || oy === 'scroll') continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const t = range.getBoundingClientRect();
      const c = clip.getBoundingClientRect();
      if (t.height < 2 || t.right <= c.left || t.left >= c.right) continue;
      if (t.top < c.top - 1 || t.bottom > c.bottom + 1) out.push(`text cropped: ${name(el)} (${Math.round(t.height)}px line in ${Math.round(c.height)}px ${name(clip)})`);
    }

    // List rows match their size token.
    const css = getComputedStyle(document.documentElement);
    const token = { 'lr-tree': parseFloat(css.getPropertyValue('--h-tree')), 'lr-nav': parseFloat(css.getPropertyValue('--h-nav')) };
    for (const row of document.querySelectorAll('.lr')) {
      if (!shown(row)) continue;
      const size = row.classList.contains('lr-nav') ? 'lr-nav' : 'lr-tree';
      const h = row.getBoundingClientRect().height;
      if (Math.abs(h - token[size]) > 0.5) out.push(`row height: ${name(row)} is ${h}px, ${size} is ${token[size]}px`);
    }

    // A control stays inside its pane unless a box between them scrolls or clips it (Home's search field at 1024 wide).
    for (const pane of document.querySelectorAll('.pane')) {
      if (!shown(pane)) continue;
      const p = pane.getBoundingClientRect();
      for (const el of pane.querySelectorAll('input, textarea, button, [role="button"], [role="searchbox"]')) {
        if (!shown(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.left >= p.left - 1 && r.right <= p.right + 1) continue;
        let held = false;
        for (let a = el.parentElement; a && a !== pane; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') { held = true; break; }
        if (!held) out.push(`outside its pane: ${name(el)} at ${Math.round(r.left)}-${Math.round(r.right)}, pane ${Math.round(p.left)}-${Math.round(p.right)}`);
      }
    }

    // Siblings in a one-line flex row do not overlap (a negative margin, as on a sash, is a chosen overlap).
    for (const row of document.querySelectorAll('body *')) {
      const s = getComputedStyle(row);
      if (!s.display.endsWith('flex') || !s.flexDirection.startsWith('row') || s.flexWrap !== 'nowrap' || !shown(row)) continue;
      const kids = [...row.children].filter((k) => {
        const ks = getComputedStyle(k);
        return shown(k) && !/absolute|fixed/.test(ks.position) && parseFloat(ks.marginLeft) >= 0 && parseFloat(ks.marginRight) >= 0;
      });
      for (let i = 1; i < kids.length; i++) {
        const a = kids[i - 1].getBoundingClientRect();
        const b = kids[i].getBoundingClientRect();
        const lap = s.flexDirection === 'row' ? a.right - b.left : b.right - a.left;
        if (lap > 1) out.push(`overlap ${Math.round(lap)}px: ${name(kids[i - 1])} and ${name(kids[i])} in ${name(row)}`);
      }
    }
    return [...new Set(out)];
  });
}

for (const size of sizes) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });
    for (const [screen, open] of Object.entries(screens)) {
      test(`layout ${screen}`, async ({ page }) => {
        await open(page);
        await page.waitForTimeout(200);
        expect(await problems(page)).toEqual([]);
      });
    }
  });
}

// Long content (stub cookie av-long=1 and long Codex rows) with the sidebar at its narrowest and widest drag width.
const longTitle = 'Find out why the nightly export to the warehouse drops rows when a store changes its opening hours on a national holiday';
const longRows = [
  ...wiki,
  ...tasks,
  row('items', 'tL', { title: longTitle, text: '', status: 'open', at: (tasks[0].fields as { at: number }).at }),
  row('items', 'tN', { title: 'Проверить экспорт 日本語のレポート Ærøskøbing', text: '', status: 'open', at: (tasks[0].fields as { at: number }).at }),
  ...Array.from({ length: 110 }, (_, i) => row('items', `tx${i}`, { title: `Store ${1000 + i * 37} opening hours`, text: '', status: 'open', at: (tasks[1].fields as { at: number }).at })),
];
const longScreens: Record<string, (page: Page) => Promise<void>> = {
  sidebar: screens.sidebar,
  'source-control': async (page) => {
    await page.goto('/');
    await page.locator('.activitybar [data-view="changes"]').click();
    await expect(page.locator('.scm-file').first()).toBeVisible();
  },
  explorer: screens.explorer,
  chat: screens.chat,
  home: (page) => codexList(page, 'today', longRows),
  tasks: (page) => codexList(page, 'Tasks', longRows),
  finance: screens.finance,
};
for (const size of [sizes[0], { width: 1920, height: 1080 }, sizes[2]]) {
  for (const side of [200, 640]) {
    test.describe(`long ${size.width}x${size.height} sidebar ${side}`, () => {
      test.use({ viewport: size });
      for (const [screen, open] of Object.entries(longScreens)) {
        test(`layout ${screen}`, async ({ page, context }) => {
          await context.addCookies([{ name: 'av-long', value: '1', domain: 'localhost', path: '/' }]);
          await page.addInitScript((w) => localStorage.setItem('agentview.sideW', String(w)), side);
          await open(page);
          await page.waitForTimeout(200);
          expect(await problems(page)).toEqual([]);
        });
      }
    });
  }
}

test.describe('fixed cases at 1440x900', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test('Home lines up with Tasks', async ({ page }) => {
    const left = async (list: string) => {
      await codexList(page, list);
      return (await page.locator('.codex-head [role="heading"]').first().boundingBox())!.x;
    };
    expect(await left('today')).toBe(await left('Tasks'));
  });
  test('Holdings show Weight in a 612px pane', async ({ page }) => {
    await screens.finance(page);
    const wrap = page.locator('.fn-holdings');
    await wrap.scrollIntoViewIfNeeded();
    expect(await wrap.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(wrap.getByRole('columnheader', { name: 'Weight' })).toBeInViewport({ ratio: 1 });
  });
  test('a sidebar saved wider than the window allows shrinks to fit', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 700 });
    await page.addInitScript(() => localStorage.setItem('agentview.sideW', '640'));
    await page.goto('/');
    expect((await page.locator('.sidebar').boundingBox())!.width).toBeLessThanOrEqual(1024 - 48 - 480 - 200);
  });
});
