import { expect, test, type Page } from './test';
import { codexList, jobs, meetings, row, screens, tasks, wiki } from './screens';

// Every design screen at three window sizes, in WebKit (what the desktop app renders): no text cropped vertically, list
// rows at their row token, no overlapping siblings in a row and no horizontal page scroll. No screenshots.
const sizes = [
  { width: 1024, height: 700 },
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
];

// After a resize, two painted frames: resize observers run, React commits and the new layout is drawn.
function painted(page: Page) {
  return page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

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
    if (root.scrollWidth > root.clientWidth + 1)
      out.push(`page scrolls sideways: ${root.scrollWidth} > ${root.clientWidth}`);

    // Text whose line box runs past the top or bottom of the nearest box that clips it, when that box does not scroll.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || seen.has(el) || !node.textContent?.trim() || !shown(el)) continue;
      seen.add(el);
      let clip: Element | null = el;
      while (clip && clip !== document.body && getComputedStyle(clip).overflowY === 'visible')
        clip = clip.parentElement;
      if (!clip || clip === document.body || !shown(clip)) continue;
      const oy = getComputedStyle(clip).overflowY;
      if (oy === 'auto' || oy === 'scroll') continue;
      // A line clamp cuts its last line with an ellipsis on purpose (board card titles).
      const clamp = getComputedStyle(clip).getPropertyValue('-webkit-line-clamp');
      if (clamp && clamp !== 'none') continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const t = range.getBoundingClientRect();
      const c = clip.getBoundingClientRect();
      if (t.height < 2 || t.right <= c.left || t.left >= c.right) continue;
      if (t.top < c.top - 1 || t.bottom > c.bottom + 1)
        out.push(
          `text cropped: ${name(el)} (${Math.round(t.height)}px line in ${Math.round(c.height)}px ${name(clip)})`,
        );
    }

    // List rows match their size token.
    const css = getComputedStyle(document.documentElement);
    const token = {
      'lr-tree': parseFloat(css.getPropertyValue('--h-tree')),
      'lr-nav': parseFloat(css.getPropertyValue('--h-nav')),
    };
    for (const row of document.querySelectorAll('.lr')) {
      if (!shown(row)) continue;
      const size = row.classList.contains('lr-nav') ? 'lr-nav' : 'lr-tree';
      const h = row.getBoundingClientRect().height;
      if (Math.abs(h - token[size]) > 0.5) out.push(`row height: ${name(row)} is ${h}px, ${size} is ${token[size]}px`);
    }

    // Tree anatomy: a row starts at the pane inset plus its level times --indent, and its icon sits --icon-gap before
    // the label. An empty `::before` slot (Home) counts as the icon; checklist rows lead with their 32px check instead.
    const gap = parseFloat(css.getPropertyValue('--icon-gap'));
    const indent = parseFloat(css.getPropertyValue('--indent'));
    for (const row of document.querySelectorAll<HTMLElement>('.lr')) {
      if (!shown(row) || row.querySelector(':scope > .lr-icon .as-check')) continue;
      const label = row.querySelector('.lr-label');
      const icon = row.querySelector(':scope > .lr-icon');
      if (!label) continue;
      const slot = getComputedStyle(row, '::before');
      const lead = !icon && slot.content !== 'none' && slot.position === 'static';
      const leadW = lead ? parseFloat(slot.width) + parseFloat(slot.marginRight) : 0;
      const l = label.getBoundingClientRect();
      if (icon && Math.abs(l.left - icon.getBoundingClientRect().right - gap) > 0.5)
        out.push(`icon gap: ${name(row)} is ${l.left - icon.getBoundingClientRect().right}px, not ${gap}px`);
      const s = getComputedStyle(row);
      const want =
        parseFloat(s.getPropertyValue('--pane-inset')) + Number(s.getPropertyValue('--lr-indent') || 0) * indent;
      const first = row.querySelector(':scope > .lr-twistie') ?? icon ?? label;
      const x = first.getBoundingClientRect().left - row.getBoundingClientRect().left - leadW;
      if (lead && Math.abs(parseFloat(slot.marginRight) - gap) > 0.5)
        out.push(`icon gap: ${name(row)} leading slot is ${slot.marginRight}, not ${gap}px`);
      if (Math.abs(x - want) > 0.5) out.push(`row start: ${name(row)} starts at ${x}px, not ${want}px`);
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
        for (let a = el.parentElement; a && a !== pane; a = a.parentElement)
          if (getComputedStyle(a).overflowX !== 'visible') {
            held = true;
            break;
          }
        if (!held)
          out.push(
            `outside its pane: ${name(el)} at ${Math.round(r.left)}-${Math.round(r.right)}, pane ${Math.round(p.left)}-${Math.round(p.right)}`,
          );
      }
    }

    // Siblings in a one-line flex row do not overlap (a negative margin, as on a sash, is a chosen overlap).
    for (const row of document.querySelectorAll('body *')) {
      const s = getComputedStyle(row);
      if (!s.display.endsWith('flex') || !s.flexDirection.startsWith('row') || s.flexWrap !== 'nowrap' || !shown(row))
        continue;
      const kids = [...row.children].filter((k) => {
        const ks = getComputedStyle(k);
        return (
          shown(k) &&
          !/absolute|fixed/.test(ks.position) &&
          parseFloat(ks.marginLeft) >= 0 &&
          parseFloat(ks.marginRight) >= 0
        );
      });
      for (let i = 1; i < kids.length; i++) {
        const a = kids[i - 1].getBoundingClientRect();
        const b = kids[i].getBoundingClientRect();
        const lap = s.flexDirection === 'row' ? a.right - b.left : b.right - a.left;
        if (lap > 1)
          out.push(`overlap ${Math.round(lap)}px: ${name(kids[i - 1])} and ${name(kids[i])} in ${name(row)}`);
      }
    }
    return [...new Set(out)];
  });
}

// Long content (stub cookie av-long=1 and long Codex rows) with the sidebar at its narrowest and widest drag width.
const longTitle =
  'Find out why the nightly export to the warehouse drops rows when a store changes its opening hours on a national holiday';
const longRows = [
  ...wiki,
  ...tasks,
  row('items', 'tL', { title: longTitle, text: '', status: 'open', at: (tasks[0].fields as { at: number }).at }),
  row('items', 'tN', {
    title: 'Проверить экспорт 日本語のレポート Ærøskøbing',
    text: '',
    status: 'open',
    at: (tasks[0].fields as { at: number }).at,
  }),
  ...Array.from({ length: 110 }, (_, i) =>
    row('items', `tx${i}`, {
      title: `Store ${1000 + i * 37} opening hours`,
      text: '',
      status: 'open',
      at: (tasks[1].fields as { at: number }).at,
    }),
  ),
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
for (const size of [sizes[0]]) {
  for (const side of [640]) {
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
    const heading = page.locator('.codex-bar [role="heading"]').first();
    await codexList(page, 'today');
    const home = (await heading.boundingBox())?.x;
    await codexList(page, 'Tasks');
    await expect(heading).toHaveText('Tasks');
    // Polled: the head moves a few pixels while the list's styles load.
    await expect.poll(async () => (await heading.boundingBox())?.x).toBe(home);
  });
  test('Holdings show value and gain in a 612px pane', async ({ page }) => {
    await screens.finance(page);
    await page.getByRole('button', { name: /^Holdings/ }).click();
    const list = page.getByRole('tree', { name: 'Holdings' });
    await list.scrollIntoViewIfNeeded();
    expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(list.locator('.lr-rest').first()).toBeInViewport({ ratio: 1 });
  });
  test('saving a Mac name renames the status bar', async ({ page }) => {
    let label = '';
    await screens['settings-about'](page);
    await page.route('**/api/settings', async (r) => {
      if (r.request().method() === 'POST') label = (r.request().postDataJSON() as { macLabel: string }).macLabel;
      await r.fulfill({ json: { deploy: false, accountLabels: {}, macLabel: label } });
    });
    await page.route('**/api/connect*', (r) => r.fulfill({ json: { hostname: label || 'mini', macs: [] } }));
    const field = page.getByRole('textbox', { name: 'Mac name' });
    await field.fill('Studio');
    await field.press('Enter');
    await expect(page.locator('.statusbar')).toContainText('Studio');
  });
  test('a sidebar saved wider than the window allows shrinks to fit', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 700 });
    await page.addInitScript(() => localStorage.setItem('agentview.sideW', '640'));
    await page.goto('/');
    // It leaves --page-fit (440px) for the pane beside it.
    expect((await page.locator('.sidebar').boundingBox())?.width).toBeLessThanOrEqual(1024 - 48 - 440);
  });
});

// The narrowest editor at 1024x700: the head search shrinks, then collapses to its icon, before a Codex title loses its first word.
test.describe('Codex head in a narrow editor', () => {
  test.use({ viewport: { width: 1024, height: 700 } });
  for (const list of ['today', 'Tasks', 'Meetings', 'Routines', 'Library']) {
    test(`${list} keeps its first word`, async ({ page }, _info) => {
      await page.addInitScript(() => localStorage.setItem('agentview.sideW', '640'));
      await codexList(page, list, [...wiki, ...tasks, ...meetings, ...jobs]);
      const head = page.locator('.codex-bar').first();
      await expect(head.getByRole('heading')).toBeVisible();
      const cut = await head.evaluate((el) => {
        const h = el.querySelector<HTMLElement>('[role="heading"]')!;
        const word = h.textContent?.split(' ')[0];
        const node = document.createTreeWalker(h, NodeFilter.SHOW_TEXT).nextNode()!;
        const range = document.createRange();
        range.setStart(node, 0);
        range.setEnd(node, word.length);
        const end = el.querySelector('.ph-end')?.getBoundingClientRect();
        const right = Math.min(h.getBoundingClientRect().right, end.left);
        return range.getBoundingClientRect().right - right;
      });
      expect(cut).toBeLessThanOrEqual(0.5);
      await expect(head.locator('.hs-field .codicon')).toBeInViewport({ ratio: 1 });
      expect(await problems(page)).toEqual([]);
    });
  }
});

// Title bar, activity bar and status bar against VS Code: 35px header with the traffic-light inset, 48px activity cells
// with 24px icons and a 2px active bar, a 22px status bar that hides low-priority items instead of wrapping or cutting.
const fakeTauri = () => {
  (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke: async () => null };
};
for (const size of [sizes[0], sizes[2]]) {
  test.describe(`chrome ${size.width}x${size.height}`, () => {
    test.use({ viewport: size });
    test.beforeEach(async ({ page, context }) => {
      await context.addCookies([{ name: 'av-long', value: '1', domain: 'localhost', path: '/' }]);
      await page.addInitScript(fakeTauri);
      await page.goto('/');
      await expect(page.locator('.statusbar')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
    });

    test('title bar', async ({ page }, _info) => {
      const bar = page.locator('.titlebar');
      await expect(bar).toHaveAttribute('data-tauri-drag-region');
      const box = (await bar.boundingBox())!;
      expect(box).toMatchObject({ x: 0, y: 0, width: size.width, height: 35 });
      const title = (await page.locator('.titlebar-title').boundingBox())!;
      expect(title.x).toBeGreaterThanOrEqual(80);
      expect(title.x + title.width).toBeLessThanOrEqual(size.width - 80);
      expect(await problems(page)).toEqual([]);
    });

    test('activity bar', async ({ page }, _info) => {
      const bar = (await page.locator('.activitybar').boundingBox())!;
      const cells = page.locator('.activitybar > button');
      const boxes = await cells.evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return {
            w: r.width,
            h: r.height,
            bottom: r.bottom,
            icon: el.querySelector('.codicon')?.getBoundingClientRect().width,
          };
        }),
      );
      for (const b of boxes) {
        expect(b.icon).toBe(24);
        expect(b.bottom).toBeLessThanOrEqual(bar.y + bar.height + 0.5);
        expect(b.h).toBeGreaterThanOrEqual(32);
        if (size.height >= 900) expect(b).toMatchObject({ w: 47, h: 48 }); // 48px bar less its 1px border
      }
      const view = page.locator('.activitybar [data-view="changes"]');
      await view.click();
      await expect(view).toHaveClass(/active/);
      expect(await view.evaluate((el) => getComputedStyle(el, '::before').width)).toBe('2px');
      const other = page.locator('.activitybar [data-view="explorer"]');
      const rest = await other.evaluate((el) => getComputedStyle(el).color);
      await other.hover();
      await expect.poll(() => other.evaluate((el) => getComputedStyle(el).color)).not.toBe(rest);
    });

    test('status bar', async ({ page }, _info) => {
      const bar = page.locator('.statusbar');
      // The desktop app's "Desktop update ready" item, which a browser never renders (appUpdate.ts).
      await bar.evaluate((el) => {
        const item = document.createElement('span');
        item.className = 'item update';
        item.textContent = 'Desktop update ready';
        el.querySelector('.spacer')?.after(item);
      });
      const check = async () => {
        await page.waitForTimeout(100);
        expect((await bar.boundingBox())?.height).toBe(22);
        expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
        const shown = await bar.evaluate((el) =>
          [...el.querySelectorAll<HTMLElement>('.item')]
            .filter((i) => i.offsetParent)
            .map((i) => ({
              text: i.textContent?.trim(),
              top: i.getBoundingClientRect().top,
              right: i.getBoundingClientRect().right,
              cut: i.scrollWidth > i.clientWidth,
              drop: i.closest('[data-drop]')?.getAttribute('data-drop') ?? null,
            })),
        );
        expect(new Set(shown.map((i) => i.top)).size).toBe(1);
        const update = shown.find((i) => i.text === 'Desktop update ready')!;
        expect(update.cut).toBe(false);
        expect(update.right).toBeLessThanOrEqual(page.viewportSize()?.width);
        const dropped = await bar.evaluate((el) =>
          [...el.querySelectorAll('[data-dropped]')].map((d) => Number(d.getAttribute('data-drop'))),
        );
        const kept = shown.filter((i) => i.drop).map((i) => Number(i.drop));
        if (dropped.length && kept.length) expect(Math.max(...dropped)).toBeLessThan(Math.min(...kept));
        return dropped;
      };
      expect(await check()).toEqual([]);
      await bar.locator('button.item').first().hover();
      // Narrower than the layout allows, so the bar must drop items: lowest priority first, the update item stays whole.
      await page.setViewportSize({ width: 420, height: size.height });
      expect((await check()).length).toBeGreaterThan(0);
      await page.setViewportSize(size);
      expect(await check()).toEqual([]);
    });
  });
}

// Command palette and file switcher against VS Code quick input: a box at most 600px wide under the title bar, 22px rows,
// a long label ending in an ellipsis before its muted description.
for (const size of [sizes[0], sizes[1]]) {
  test.describe(`quick input ${size.width}x${size.height}`, () => {
    test.use({ viewport: size });
    test.beforeEach(async ({ context }) => {
      await context.addCookies([{ name: 'av-long', value: '1', domain: 'localhost', path: '/' }]);
    });

    for (const name of ['palette', 'palette-query', 'file-switcher'] as const) {
      test(name, async ({ page }, _info) => {
        for (const scheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
          await screens[name](page);
          const box = (await page.getByRole('dialog').boundingBox())!;
          expect(box.width).toBeLessThanOrEqual(600);
          expect(Math.abs(box.x + box.width / 2 - size.width / 2)).toBeLessThanOrEqual(1);
          const rows = await page
            .getByRole('option')
            .evaluateAll((els) =>
              els.filter((el) => !el.querySelector('.palette-detail')).map((el) => el.getBoundingClientRect().height),
            );
          expect(rows.length).toBeGreaterThan(0);
          for (const h of rows) expect(h).toBe(22);
          expect(await problems(page)).toEqual([]);
          if (name === 'file-switcher' && scheme === 'light') {
            const cut = await page
              .getByRole('option')
              .filter({ hasText: 'long-enough' })
              .evaluate((el) => {
                const name = el.querySelector('.fs-name')!,
                  dir = el.querySelector('.fs-dir')!;
                return {
                  cut: name.scrollWidth > name.clientWidth,
                  dir: dir.getBoundingClientRect().width,
                  gap: dir.getBoundingClientRect().left - name.getBoundingClientRect().right,
                  inside: el.getBoundingClientRect().right - dir.getBoundingClientRect().right,
                };
              });
            expect(cut.cut).toBe(true);
            expect(cut.dir).toBeGreaterThan(100);
            expect(cut.gap).toBeGreaterThanOrEqual(0);
            expect(cut.inside).toBeGreaterThanOrEqual(0);
          }
        }
      });
    }
  });
}

test.describe('quick input states', () => {
  test.use({ viewport: { width: 1024, height: 700 } });
  test('no match', async ({ page }, _info) => {
    await screens.palette(page);
    await page.getByRole('dialog').getByRole('textbox').fill('zzqqxx');
    await expect(page.getByRole('dialog').getByRole('status')).toHaveText('No matching results');
    await page.keyboard.press('Escape');
    await screens['file-switcher'](page);
    await page.getByRole('dialog').getByRole('textbox').fill('zzqqxx');
    await expect(page.getByRole('dialog').getByRole('status')).toHaveText('No matching results');
    expect(await problems(page)).toEqual([]);
  });
  test('opening one quick input closes the other', async ({ page }) => {
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await screens.palette(page);
    await page.keyboard.press(`${mod}+p`);
    await expect(page.getByRole('dialog', { name: 'Go to file' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press(`${mod}+Shift+p`);
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
  });
  test('sits under the desktop title bar', async ({ page }) => {
    await page.addInitScript(fakeTauri);
    await screens.palette(page);
    await page.getByRole('dialog').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const bar = (await page.locator('.titlebar').boundingBox())!;
    expect((await page.getByRole('dialog').boundingBox())?.y).toBe(bar.y + bar.height + 6);
  });
});

// Text contrast as painted, in light and dark: every visible text (muted included) against the background under it,
// with alpha and opacity applied, reaches 4.5:1. Tokens are checked in styles/contrast.test.ts; this catches CSS that
// dims or recolours text on top of them (opacity on menu keys, muted counts on a selected segment).
function lowContrast(page: Page) {
  return page.evaluate(() => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', {
      willReadFrequently: true,
    })!;
    const rgba = (c: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const over = (top: number[], under: number[]) =>
      [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
    const lum = (c: number[]) => {
      const [r, g, b] = c
        .slice(0, 3)
        .map((v) => v / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: number[], b: number[]) => {
      const [h, l] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (h + 0.05) / (l + 0.05);
    };
    const out: string[] = [];
    const seen = new Set<Element>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || seen.has(el) || !node.textContent?.trim()) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (r.width < 2 || r.height < 2 || s.visibility === 'hidden') continue;
      if (
        el.closest(
          '[aria-disabled="true"], :disabled, .ui-field-disabled, [hidden], .xterm, .cm-content, .cm-gutters, iframe, .ds-bad-faint, svg',
        )
      )
        continue;
      const fg = rgba(s.color);
      let alpha = fg[3];
      const layers: number[][] = [];
      for (let a: Element | null = el; a; a = a.parentElement) {
        const as = getComputedStyle(a);
        alpha *= Number(as.opacity);
        const bg = rgba(as.backgroundColor);
        if (bg[3] > 0) layers.push(bg);
        if (bg[3] >= 1) break;
      }
      let bg = [255, 255, 255, 1];
      for (const l of layers.reverse()) bg = over(l, bg);
      if (alpha === 0) continue;
      const c = ratio(over([fg[0], fg[1], fg[2], alpha], bg), bg);
      if (c < 4.5)
        out.push(
          `${c.toFixed(2)} ${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 2).join('.')} "${node.textContent.trim().slice(0, 30)}" fg ${s.color} op ${alpha.toFixed(2)} bg ${bg.slice(0, 3).map(Math.round)}`,
        );
    }
    return out;
  });
}

// Long sessions (stub cookie av-long=1): a 2000-message chat and a 2000-file Explorer root. Scrolling each to the end and
// back has at most a few requestAnimationFrame gaps over 50ms, and row windowing keeps the rendered rows bounded.
const JANK_MS = 50;
const MAX_JANK = 3;
const MAX_ROWS = { chat: 400, explorer: 150 };

async function scrollJank(page: Page, selector: string, passes = 4, jump = false) {
  return page.evaluate(
    async ([sel, passes, jump]) => {
      const box = document.querySelector(sel) as HTMLElement;
      const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
      const gaps: number[] = [];
      let last = await frame();
      const tick = async () => {
        const t = await frame();
        gaps.push(t - last);
        last = t;
      };
      const step = jump ? box.scrollHeight : Math.max(box.clientHeight / 2, 100);
      const pass = async (down: boolean) => {
        for (let i = 0; i < 1000; i++) {
          const before = box.scrollTop;
          box.scrollTop += down ? step : -step;
          await tick();
          if (box.scrollTop === before) break;
        }
      };
      for (let i = 0; i < passes; i++) await pass(i % 2 === 1);
      return { jank: gaps.filter((g) => g > 50).map(Math.round), frames: gaps.length };
    },
    [selector, passes, jump] as const,
  );
}

test.describe('long session scrolling', () => {
  for (const size of [sizes[0], sizes[1], sizes[2]]) {
    test(`long chat and tree ${size.width}x${size.height}`, async ({ page, context }, info) => {
      // Frame gaps are checked at 1440 only; the other sizes jump to the top and back to the end to check the row window.
      const jank = size.width === 1440;
      const passes = jank ? 4 : 2;
      test.skip(info.project.name !== 'webkit', 'WebKit renders what the desktop app shows');
      test.slow();
      await page.setViewportSize(size);
      await context.addCookies([{ name: 'av-long', value: '1', domain: 'localhost', path: '/' }]);
      await page.goto('/?chat=c5');
      await expect(page.locator('.tr').getByText('Reply 1999:', { exact: false })).toBeVisible();
      const chat = await scrollJank(page, '.tr', passes, !jank);
      const chatRows = await page.locator('.tr-rows > *').count();
      expect(chatRows, 'chat rows in the DOM').toBeLessThanOrEqual(MAX_ROWS.chat);

      await page.locator('.activitybar [data-view="explorer"]').click();
      const files = page.getByRole('tree', { name: 'Files' });
      await expect(files.locator('[data-path="file-0000.ts"]')).toBeVisible();
      const tree = await scrollJank(page, '.ex-tree', passes, !jank);
      await expect(files.locator('[data-path="file-1999.ts"]')).toBeVisible();
      // WebKit can move scrollTop when the gap under the slice unmounts; the tree stays at its end.
      const end = await files.evaluate(async (el) => {
        await new Promise((r) => setTimeout(r, 300));
        return el.scrollHeight - el.clientHeight - el.scrollTop;
      });
      expect(end, 'Explorer scrolled to the end stays there').toBeLessThanOrEqual(1);
      expect(await files.locator('.lr').count(), 'tree rows in the DOM').toBeLessThanOrEqual(MAX_ROWS.explorer);
      // A keyboard move to a row outside the rendered slice scrolls it back into view.
      await files.locator('[data-path="file-1999.ts"]').click();
      await files.evaluate((el) => {
        el.scrollTop = 0;
      });
      await expect(files.locator('[data-path="file-1999.ts"]')).toHaveCount(0);
      await page.keyboard.press('ArrowUp');
      await expect(files.locator('[data-path="file-1998.ts"]')).toBeInViewport();
      if (jank) {
        expect(
          chat.jank.length,
          `chat frames over ${JANK_MS}ms: ${chat.jank.join(', ')} of ${chat.frames}`,
        ).toBeLessThanOrEqual(MAX_JANK);
        expect(
          tree.jank.length,
          `tree frames over ${JANK_MS}ms: ${tree.jank.join(', ')} of ${tree.frames}`,
        ).toBeLessThanOrEqual(MAX_JANK);
      }
    });
  }
});

// Long code and terminal (stub cookie av-long=1): the changed file has 5000 lines, 300-character lines and a long path,
// the terminal 3000 lines of scrollback with lines wider than the window. No cropping or overlap, light and dark.
async function openLongCode(page: Page) {
  await page.goto('/');
  await page.locator('.activitybar [data-view="changes"]').click();
  await page.locator('.scm-file').filter({ hasText: 'the-session-store-migration' }).first().click();
  await expect(page.locator('.cd-pane .cm-editor').first()).toBeVisible();
  await expect(page.locator('.cd-pane .cm-content').first()).toContainText('row0');
  await page.mouse.move(5, 5);
}

const longWork: Record<string, (page: Page) => Promise<void>> = {
  code: openLongCode,
  terminal: async (page) => {
    await openLongCode(page);
    await page.evaluate(() => window.dispatchEvent(new Event('agentview:terminal')));
    await expect(page.locator('.xterm-rows:visible').filter({ hasText: '~/agentview' })).toBeVisible();
  },
};

test.describe('long code and terminal', () => {
  for (const size of [sizes[0], sizes[2]]) {
    for (const [screen, open] of Object.entries(longWork)) {
      test(`${screen} ${size.width}x${size.height}`, async ({ page, context }, info) => {
        test.setTimeout(45_000);
        test.skip(info.project.name !== 'webkit', 'WebKit renders what the desktop app shows');
        await page.setViewportSize(size);
        await context.addCookies([{ name: 'av-long', value: '1', domain: 'localhost', path: '/' }]);
        await open(page);
        for (const scheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
          await page.waitForTimeout(200);
          expect(await problems(page), scheme).toEqual([]);
        }
        if (screen === 'terminal') {
          // In an editor under 400px (900 wide with the sidebar opened by hand) the tabs move into the menu; wider, a
          // long tab name ends in an ellipsis.
          const tab = page.locator('.term-tab').filter({ hasText: 'bun test' });
          if (size.width === 1024) {
            await page.setViewportSize({ width: 900, height: size.height });
            await page.locator('.activitybar [data-view="explorer"]').click();
            await expect(tab).toBeHidden();
            await page.getByRole('button', { name: 'Terminals and settings' }).click();
            await page.getByRole('menuitem', { name: /bun test/ }).click();
          } else {
            await expect(tab).toBeVisible();
            expect(await tab.locator('.term-tab-name').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
          }
        }
        if (screen === 'code') {
          // The diff finds the changed lines; the merge default gave up on a long file and showed it all deleted.
          expect(await page.locator('.cd-pane .cm-deletedChunk .cm-deletedLine').count()).toBeLessThan(100);
          // Idle it has 0 to 2 slow frames; next to 5 other WebKit workers up to 7 of 124, so the limit is a share, at 1024 only
          // (at 2560 under load up to 19 of 55, idle 1).
          if (size.width === 1024) {
            await page.waitForTimeout(500);
            const code = await scrollJank(page, '.cd-pane .cm-scroller');
            expect(
              code.jank.length,
              `code frames over ${JANK_MS}ms: ${code.jank.join(', ')} of ${code.frames}`,
            ).toBeLessThanOrEqual(code.frames / 10);
          }
        }
      });
    }
  }
});

// Every inline copy button answers with CopyButton's check: a chat code block, a diagram and a reply.
test('copy buttons show the check', async ({ page }, info) => {
  test.skip(info.project.name !== 'webkit', 'WebKit renders what the desktop app shows');
  // CSS locators, since the accessible name changes to Copied.
  const check = async (btn: ReturnType<Page['locator']>, name: string) => {
    await expect(btn).toHaveAccessibleName(name);
    await btn.hover();
    await btn.click();
    await expect(btn.locator('.codicon-check')).toBeVisible();
    await expect(btn).toHaveAccessibleName('Copied');
  };
  // Headless WebKit denies clipboard writes, so the copy resolves without one.
  await page.addInitScript(() =>
    Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.resolve() }),
  );
  await page.goto('/?chat=c1');
  const code = page.locator('.brief .tr [id="turn-a1"] .md-code');
  await code.hover();
  await check(code.locator('[data-copy]'), 'Copy code');
  await page.goto('/?chat=c3');
  const reply = page.locator('.brief .tr [id="turn-ad"]');
  await expect(reply.getByText('The end.')).toBeVisible();
  const dia = reply.locator('.md-dia').first();
  // The diagram renders after the reply; clicking copy before that races its first render.
  await expect(dia.locator('.md-dia-svg svg')).toBeVisible();
  await dia.hover();
  await check(dia.locator('.md-acts .ib'), 'Copy diagram source');
  await check(reply.locator('.tr-acts .ib').first(), 'Copy reply');
});

// One load per screen: layout at the three window sizes (resized, not reloaded), then text contrast in light and in dark
// (the theme follows the system setting live).
test.describe('screens', () => {
  test.use({ viewport: sizes[1] });
  for (const [screen, open] of Object.entries(screens)) {
    test(`layout and contrast ${screen}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
      await open(page);
      for (const size of [sizes[1], sizes[0], sizes[2]]) {
        await page.setViewportSize(size);
        await painted(page);
        expect(await problems(page), `${size.width}x${size.height}`).toEqual([]);
      }
      await page.setViewportSize(sizes[1]);
      expect(await lowContrast(page), 'light').toEqual([]);
      await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await painted(page);
      expect(await lowContrast(page), 'dark').toEqual([]);
    });
  }
});

// One row on Finance, Travel, Usage and Settings: an --h-nav row (48 at most), its label --list-pad in from the row's
// edge and at most one meta line.
test('Finance, Travel, Usage and Settings rows share one shape', async ({ page }) => {
  for (const name of ['finance', 'travel', 'usage', 'settings'] as const) {
    await screens[name](page);
    const row = page.locator('.sr-nav').first();
    const box = await row.boundingBox();
    const label = await row.locator('.sr-label').boundingBox();
    if (!box || !label) throw new Error(`${name}: no row`);
    expect(box.height, name).toBeGreaterThanOrEqual(28);
    expect(box.height, name).toBeLessThanOrEqual(48);
    expect(Math.round(label.x - box.x), name).toBe(16);
    expect(await row.locator('.sr-hint').count(), name).toBeLessThanOrEqual(1);
  }
});

// One row on Home, Tasks and Meetings: the same --h-nav height, its first glyph (check circle or title) on the page
// title's edge, and one meta line.
test('Home, Tasks and Meetings rows share one shape', async ({ page }) => {
  const heading = page.locator('.codex-bar [role="heading"]').first();
  for (const [list, title] of [
    ['today', 'Ship the release notes'],
    ['Tasks', 'Ship the release notes'],
    ['Meetings', 'Payments sync'],
  ] as const) {
    await codexList(page, list, [...tasks, ...meetings]);
    const row = page.locator('.lr-nav', { hasText: title }).first();
    await expect(row).toBeVisible();
    const box = await row.boundingBox();
    const first = await row.locator('> :is(.lr-icon, .lr-label)').first().boundingBox();
    const edge = (await heading.boundingBox())?.x;
    if (!box || !first || edge === undefined) throw new Error(`${list}: no row`);
    expect(box.height, list).toBe(28);
    expect(Math.round(first.x - edge), list).toBe(0);
    expect(await row.locator('.lr-desc').count(), list).toBe(1);
  }
});
