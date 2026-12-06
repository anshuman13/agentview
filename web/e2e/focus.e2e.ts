import { expect, test, type Locator, type Page } from './test';
import { codexList, jobs, meetings, openCode, openExplorer, screens, tasks, wiki } from './screens';

// Keyboard and focus on each main screen: Tab reaches rows and buttons that show the focus ring, a mouse click shows
// none, Esc in an overlay returns focus to its trigger and Up/Down move through lists.

// Tabs up to `steps` times from `start`, returning each focused element that shows no ring.
async function ringless(page: Page, steps = 40) {
  const tab = page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab';
  const out: string[] = [];
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press(tab);
    const miss = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const ring = (e: Element, pseudo?: string) => {
        const s = getComputedStyle(e, pseudo);
        return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow !== 'none' && s.boxShadow !== '');
      };
      if (ring(el) || ring(el, '::after') || ring(el, '::before')) return null;
      if (el.closest('.cm-editor') || el.tagName === 'IFRAME') return null;
      // A text field may show focus on its box instead (the composer card): some ancestor's border or ring changes on blur.
      if (el.matches('input, textarea, [contenteditable="true"]')) {
        const boxes: Element[] = [];
        for (let a: Element | null = el.parentElement, i = 0; a && i < 4; a = a.parentElement, i++) boxes.push(a);
        const look = () => boxes.map((b) => { const s = getComputedStyle(b); return `${s.borderTopColor}|${s.outlineStyle}${s.outlineColor}|${s.boxShadow}`; }).join();
        const on = look();
        el.blur();
        const off = look();
        el.focus();
        if (on !== off) return null;
      }
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}"`;
    });
    if (miss) out.push(miss);
  }
  return [...new Set(out)];
}

const tabScreens: Record<string, (page: Page) => Promise<void>> = {
  sidebar: screens.sidebar,
  chat: screens.chat,
  home: screens.home,
  tasks: (page) => codexList(page, 'Tasks'),
  'source-control': screens['source-control'],
  settings: screens.settings,
};

for (const [name, open] of Object.entries(tabScreens)) {
  test(`focus ring on ${name}`, async ({ page }) => {
    await open(page);
    await page.mouse.move(1, 899);
    expect(await ringless(page)).toEqual([]);
  });
}

const focused = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null;
  return { label: (el?.getAttribute('aria-label') ?? el?.textContent ?? '').trim().slice(0, 40), visible: !!el?.matches(':focus-visible') };
});

test('a mouse click on a row or button shows no ring', async ({ page }) => {
  await screens.sidebar(page);
  const row = page.locator('.chat-row').filter({ hasText: 'Detached checkout' }).first();
  await row.click();
  expect(await row.evaluate((el) => el.matches(':focus-visible'))).toBe(false);
  await openExplorer(page);
  const files = page.getByRole('tree', { name: 'Files' });
  await files.locator('[data-path="server/src/session/build.ts"]').click();
  await expect(files).toBeFocused();
  expect(await files.evaluate((el) => el.matches(':focus-visible'))).toBe(false);
});

// Opens an overlay from `trigger` with the keyboard, checks `open` shows, presses Esc and checks focus is back on the trigger.
async function escReturns(page: Page, trigger: ReturnType<Page['locator']>, open: ReturnType<Page['locator']>, key = 'Enter') {
  await trigger.focus();
  await page.keyboard.press(key);
  await expect(open).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(open).toBeHidden();
  await expect(trigger).toBeFocused();
}

test('Esc in a menu, popover, dialog or QuickPick returns focus to its trigger', async ({ page }) => {
  await screens.sidebar(page);
  const more = page.locator('.chat-row').filter({ hasText: 'Detached checkout' }).first();
  await more.hover();
  await escReturns(page, more.getByRole('button', { name: 'More' }), page.getByRole('menu'));
  await escReturns(page, page.locator('.cp-mode'), page.locator('.ui-popover:popover-open, [role="menu"], [role="dialog"]').first());
  await page.goto('/design/confirm');
  await escReturns(page, page.getByRole('button', { name: 'Open destructive' }), page.getByRole('alertdialog').or(page.getByRole('dialog')).first());
  await page.goto('/design/popover');
  await escReturns(page, page.getByRole('button', { name: 'Filters' }).first(), page.locator('.ui-popover:popover-open'));
  await screens.sidebar(page);
  const settings = page.locator('.activitybar').getByRole('button', { name: 'Settings' });
  await settings.focus();
  const switcher = page.getByRole('dialog', { name: 'Go to file' });
  await expect(async () => {
    if (!(await switcher.isVisible())) await page.keyboard.press('Meta+P');
    await expect(switcher).toBeVisible({ timeout: 500 });
  }).toPass();
  await page.keyboard.press('Escape');
  await expect(switcher).toBeHidden();
  await expect(settings).toBeFocused();
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await settings.focus();
  await page.keyboard.press('Meta+Shift+P');
  await expect(palette).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(settings).toBeFocused();
});

// Focuses `first`, presses Down then Up, and checks focus moved to a different row of the same kind and back.
async function arrows(page: Page, first: ReturnType<Page['locator']>, kind: string) {
  await first.focus();
  await expect(first).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(first).not.toBeFocused();
  const next = await focused(page);
  expect(await page.evaluate((k) => !!document.activeElement?.matches(k), kind)).toBe(true);
  expect(next.visible).toBe(true);
  await page.keyboard.press('ArrowUp');
  await expect(first).toBeFocused();
}

test('Up and Down move through the chat list', async ({ page }) => {
  await screens.sidebar(page);
  await arrows(page, page.locator('.sidebar .chat-row').first(), '.chat-row');
});

// The Explorer keeps focus on the tree and moves its selected row (aria-activedescendant), which shows the ring.
test('Up and Down move through the Explorer tree', async ({ page }) => {
  await openExplorer(page);
  const files = page.getByRole('tree', { name: 'Files' });
  const ring = () => files.evaluate((el) => { const r = el.querySelector('.lr.selected'); return r && r.id === el.getAttribute('aria-activedescendant') && getComputedStyle(r).outlineStyle !== 'none' ? r.getAttribute('data-path') : null; });
  await files.locator('[data-path="server/src/session/compaction.ts"]').click();
  await page.keyboard.press('ArrowDown');
  await expect(files).toBeFocused();
  expect(await ring()).toBe('server/src/session/a-rather-long-file-name-for-the-session-store-migration.ts');
  await page.keyboard.press('ArrowUp');
  expect(await ring()).toBe('server/src/session/compaction.ts');
});

const lists: Record<string, unknown[]> = { Tasks: [...wiki, ...tasks], Meetings: meetings, Wiki: wiki, Jobs: jobs };
for (const [list, rows] of Object.entries(lists)) {
  test(`Up and Down move through the Codex ${list} list`, async ({ page }) => {
    await codexList(page, list, rows);
    await arrows(page, page.locator(list === 'Tasks' ? '.tasks [data-row]' : '.as-editor .lr-list .lr').first(), '.as-editor .lr');
  });
}

// Right-click on a row opens the same Menu as its ⋯ button, at the pointer, instead of the browser menu.
const rowMenus: Record<string, [(page: Page) => Promise<void>, (page: Page) => Locator]> = {
  chats: [screens.sidebar, (p) => p.locator('.sidebar .chat-row').filter({ hasText: 'Fix the login bug' }).first()],
  builds: [screens.sidebar, (p) => p.locator('.sidebar .chat-build').first()],
  explorer: [openExplorer, (p) => p.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]')],
  'open-editors': [async (p) => { await openCode(p); await openExplorer(p); }, (p) => p.getByRole('tree', { name: 'Open editors' }).locator('.lr').first()],
  'source-control': [screens['source-control'], (p) => p.locator('.scm-file').filter({ hasText: 'login.ts' }).first()],
  tasks: [(p) => codexList(p, 'Tasks'), (p) => p.locator('.tasks [data-row]').first()],
  meetings: [(p) => codexList(p, 'Meetings', [...wiki, ...tasks, ...meetings]), (p) => p.locator('.as-editor .lr-list .lr').first()],
  jobs: [(p) => codexList(p, 'Jobs', [...wiki, ...tasks, ...jobs]), (p) => p.locator('.as-editor .lr-list .lr').first()],
  wiki: [screens.wiki, (p) => p.locator('.wk-rows .lr').filter({ hasText: 'Release process' })],
  ideas: [screens.home, (p) => p.getByRole('treeitem', { name: /^I can help/ }).first()],
};
for (const [name, [open, row]] of Object.entries(rowMenus)) {
  test(`right-click opens the row menu in ${name}`, async ({ page }, info) => {
    await open(page);
    await row(page).click({ button: 'right' });
    const menu = page.locator('[role=menu]');
    await expect(menu).toBeVisible();
    await menu.evaluate((n) => Promise.all(n.getAnimations().map((a) => a.finished)));
    await page.screenshot({ path: `e2e/shots/${info.project.name}/context-${name}.png`, animations: 'disabled', caret: 'hide' });
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  });
}
