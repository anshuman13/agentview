import { expect, test, type Locator, type Page } from './test';
import { shoot, type State } from './shots';
import { codexList, jobs, meetings, openCode, openExplorer, screens, tasks, tree, wiki } from './screens';

// The design screens, captured in light and dark by the webkit project into e2e/shots/webkit/.

// Interactive states shot after a screen opens, as <screen>-<state>-<scheme>.png.
const states: Record<string, State[]> = {
  tasks: [{ name: 'work', open: (p) => p.getByRole('radio', { name: 'Work' }) }],
  'meetings-list': [{ name: 'menu', open: (p) => p.locator('.codex-head').getByRole('button', { name: 'More' }) }],
  'jobs-list': [{ name: 'row-hover', hover: (p) => p.locator('.jb-row').first() }],
  chat: [
    {
      name: 'reply-hover',
      hover: (p) => p.locator('.brief .tr-assistant').filter({ hasText: 'Fixed the session length' }),
    },
    { name: 'stop-press', press: (p) => p.locator('.brief-input').getByRole('button', { name: /^Stop/ }) },
    { name: 'state-open', open: (p) => p.locator('.brief .tl-state') },
  ],
  explorer: [
    { name: 'tree-hover', hover: (p) => p.locator('[data-path="server/src/session/compaction.ts"]') },
    { name: 'nest-open', open: (p) => p.locator('[data-path="server/src/session/build.ts"] .lr-twistie') },
  ],
  home: [
    { name: 'task-hover', hover: (p) => p.locator('.ov-task') },
    { name: 'idea-hover', hover: (p) => p.locator('.ov-ask .lr').filter({ hasText: 'I can help' }) },
  ],
};

for (const [name, open] of Object.entries(screens)) {
  test(`design screen ${name}`, async ({ page }, info) => {
    await shoot(page, info, name, open, states[name]);
  });
}

// A tooltip sits beside its trigger, never at the window's top-left (Settings > Models showed "OpenRouter" there).
async function besideTrigger(page: Page, trigger: Locator) {
  await trigger.hover();
  const tip = page.locator('.ui-tooltip:popover-open');
  await expect(tip).toBeVisible();
  const t = (await trigger.boundingBox())!;
  const b = (await tip.boundingBox())!;
  expect(b.y + b.height <= t.y + 1 || b.y >= t.y + t.height - 1).toBe(true);
  expect(Math.min(Math.abs(b.y + b.height - t.y), Math.abs(b.y - t.y - t.height))).toBeLessThanOrEqual(8);
  expect(b.x).toBeLessThan(t.x + t.width);
  expect(b.x + b.width).toBeGreaterThan(t.x);
  await page.mouse.move(640, 790);
  await expect(tip).toBeHidden();
}

test('tooltips sit beside their trigger', async ({ page }) => {
  await screens['source-control'](page);
  await page.locator('.scm-head').hover();
  await besideTrigger(page, page.getByRole('button', { name: 'Refresh', exact: true }));
  await besideTrigger(page, page.locator('.scm-commit-row .lr-label').filter({ hasText: 'Keep the user signed in' }));
  await page.route('**/api/openrouter', (r) =>
    r.fulfill({ json: { hasKey: true, maskedKey: 'sk-...4f2a', default: 'sonnet', models: {} } }),
  );
  await page.goto('/?page=settings');
  const row = page.getByText('OpenRouter', { exact: true }).first();
  await row.scrollIntoViewIfNeeded();
  expect(await row.getAttribute('title')).toBeNull();
  await row.hover();
  await page.waitForTimeout(700);
  for (const tip of await page.locator('.ui-tooltip:popover-open').all()) {
    const b = (await tip.boundingBox())!;
    expect(b.x > 8 || b.y > 8).toBe(true);
  }
});

// Settings > Models: OpenRouter, Codex and New chats are plain rows with one background and no dividers, New chats is a
// SegmentedControl, and the info tooltip sits beside its button.
test('Settings > Models rows share one look and New chats is a SegmentedControl', async ({ page }) => {
  await screens['settings-models'](page);
  const group = page.locator('.st-group').filter({ has: page.getByText('OpenRouter', { exact: true }) });
  const look = await group.locator('.fr').evaluateAll((rows) =>
    rows.map((r) => {
      const c = getComputedStyle(r);
      return [c.backgroundColor, c.borderTopWidth, c.borderBottomWidth, c.boxShadow].join(' ');
    }),
  );
  expect(look.length).toBe(3);
  expect(new Set(look)).toEqual(new Set(['rgba(0, 0, 0, 0) 0px 0px none']));
  const chats = page.getByRole('radiogroup', { name: 'New chats' });
  await expect(chats.getByRole('radio')).toHaveCount(3);
  await expect(chats.getByRole('radio', { name: 'Claude' })).toHaveAttribute('aria-checked', 'true');
  await group.locator('.sh').hover();
  await besideTrigger(page, page.getByRole('button', { name: 'About models' }));
});

test('list rows move with arrows, Home, End and type-ahead', async ({ page }) => {
  await screens['source-control'](page);
  const tree = page.getByRole('tree', { name: 'Source control' });
  const first = tree.locator('.lr').first();
  // A row focused while the list is still filling in can be replaced, which drops the focus; focus again until it holds.
  await expect(async () => {
    await first.focus();
    await expect(first).toBeFocused({ timeout: 500 });
  }).toPass();
  await page.keyboard.press('ArrowDown');
  await expect(tree.locator('.lr').nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(tree.locator('.lr').last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(first).toBeFocused();
  await page.keyboard.type('add');
  await expect(tree.locator('.lr').filter({ hasText: 'Add a test' })).toBeFocused();
  await expect(tree.locator('.lr[tabindex="0"]')).toHaveCount(1);
});

// Sidebar build rows: the state, the More button and "Writing spec" stay in their places at every sidebar width, and
// the title is cut only after the description is gone.
test('sidebar build rows keep their places at 240, 300 and 400px', async ({ page }) => {
  await screens.sidebar(page);
  const spec = page.locator('.chat-build').filter({ hasText: 'Polish the sidebar build rows' });
  const running = page.locator('.chat-build').filter({ hasText: 'e2e suite' });
  await expect(spec).toBeVisible();
  let ends: number[] | null = null;
  for (const w of [240, 300, 400]) {
    await page.evaluate(
      (w) => document.querySelector<HTMLElement>('.workbench')!.style.setProperty('--sidebar-w', `${w}px`),
      w,
    );
    await expect
      .poll(() => page.locator('.sidebar').evaluate((n) => Math.round(n.getBoundingClientRect().width)))
      .toBe(w);
    const side = (await page.locator('.sidebar').boundingBox())!;
    await expect(spec.locator('.lr-desc')).toContainText('Writing spec');
    await expect(spec.locator('.lr-trail .chat-run')).toHaveCount(0);
    await expect(page.locator('.chat-row:not(.chat-build) .lr-trail .chat-run[aria-label="Running"]')).toHaveText('');
    const at: number[] = [];
    const rest = (await running.locator('.lr-rest').boundingBox())!;
    at.push(side.x + side.width - (rest.x + rest.width));
    for (const r of [running, spec]) {
      await r.hover();
      const more = (await r.getByRole('button', { name: 'More' }).boundingBox())!;
      at.push(side.x + side.width - (more.x + more.width));
    }
    await page.mouse.move(640, 790);
    if (ends) at.forEach((x, i) => expect(Math.abs(x - ends![i]), `slot ${i} at ${w}px`).toBeLessThanOrEqual(1));
    ends ??= at;
    const cut = await spec.evaluate((n) => {
      const label = n.querySelector<HTMLElement>('.lr-label')!;
      return {
        label: label.scrollWidth > label.clientWidth + 1,
        desc: (() => {
          const d = n.querySelector<HTMLElement>('.lr-desc')!;
          return d.clientWidth - parseFloat(getComputedStyle(d).paddingLeft);
        })(),
      };
    });
    if (cut.label) expect(cut.desc, `description at ${w}px`).toBeLessThanOrEqual(1);
  }
});

test('Home search shows filters as tokens, one filter row and rows in the list', async ({ page }) => {
  await screens['home-search'](page);
  const field = page.getByRole('searchbox', { name: 'Search everything' });
  await expect(field).toHaveValue('ship');
  await expect(page.locator('.hs-field .tok-label')).toHaveText('Due today');
  const layer = page.locator('.hs-layer');
  await expect(layer.locator('.task-chips')).toHaveCount(1);
  await expect(layer.getByRole('radiogroup', { name: 'Search scope' })).toBeVisible();
  await expect(layer.getByRole('button', { name: 'Due today' })).toHaveAttribute('aria-pressed', 'true');
  const chips = (await layer.locator('.task-chips').boundingBox())!;
  const head = (await layer.locator('.sh-label').first().boundingBox())!;
  expect(Math.abs(head.x - chips.x)).toBeLessThanOrEqual(1);
  await field.evaluate((n: HTMLInputElement) => n.setSelectionRange(0, 0));
  await field.press('Backspace');
  await expect(page.locator('.hs-field .tok')).toHaveCount(0);
  await expect(field).toHaveValue('ship');
});

// Tasks, Meetings and Jobs start rows at the title edge and have the same search field in the header.
async function titleEdge(page: Page, row: Locator) {
  await expect(row).toBeVisible();
  await expect(page.locator('.codex-head .hs-field')).toBeVisible();
  const title = (await page.locator('.codex-head [role=heading]').boundingBox())!;
  expect(Math.abs((await row.boundingBox())!.x - title.x)).toBeLessThanOrEqual(1);
}

test('Tasks sections start at the title edge', async ({ page }) => {
  await codexList(page, 'Tasks');
  await titleEdge(page, page.locator('.tasks .as-scroll .sh-label').first());
});

test('Meetings sections start at the title edge', async ({ page }) => {
  await codexList(page, 'Meetings', meetings);
  await titleEdge(page, page.locator('.mt-page-list .sh-label').first());
});

test('Jobs rows start at the title edge and keep More in the row', async ({ page }) => {
  await codexList(page, 'Jobs', jobs);
  const job = page.locator('.jb-row').filter({ hasText: 'Morning briefing' });
  await titleEdge(page, job.locator('.lr-label'));
  await expect(job.getByRole('button', { name: 'More' })).toBeHidden();
  await job.hover();
  await job.getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('menuitem', { name: 'Run now' })).toBeVisible();
});

test('the Show control moves and picks with the arrow keys', async ({ page }) => {
  await codexList(page, 'today');
  const show = page.getByRole('radiogroup', { name: 'Show work, personal or both' });
  await show.getByRole('radio', { name: 'All' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(show.getByRole('radio', { name: 'Work' })).toBeFocused();
  await expect(show.getByRole('radio', { name: 'Work' })).toHaveAttribute('aria-checked', 'true');
  await expect(show.locator('[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('End');
  await expect(show.getByRole('radio', { name: 'Personal' })).toHaveAttribute('aria-checked', 'true');
});

// The chat has no cards: the pane, tasks, tool output and composer carry no card border or shadow; build bar rows are
// 28px and run the full width of the chat; folds are 22px rows.
test('the chat has no cards and flat rows', async ({ page }) => {
  await screens['chat-tools'](page);
  const style = (sel: string) =>
    page
      .locator(sel)
      .first()
      .evaluate((n) => {
        const s = getComputedStyle(n);
        return { border: s.borderTopWidth, radius: s.borderTopLeftRadius, shadow: s.boxShadow };
      });
  expect(await style('.brief')).toEqual({ border: '0px', radius: '0px', shadow: 'none' });
  expect((await style('.tr-tasks')).border).toBe('0px');
  expect((await style('.cp-card')).shadow).toBe('none');
  expect((await style('.page-work .tr-detail pre')).border).toBe('0px');
  const brief = (await page.locator('.brief').boundingBox())!;
  for (const row of await page.locator('.tr-buildbar .lr').all()) {
    const b = (await row.boundingBox())!;
    expect(b.height).toBe(28);
    expect(Math.abs(b.width - brief.width)).toBeLessThanOrEqual(1);
  }
  const fold = (await page.locator('.page-work .tr-box > .lr').first().boundingBox())!;
  expect(fold.height).toBe(22);
});

test('wiki rows highlight their full width, More included, with a bare icon 6px from the label', async ({ page }) => {
  await screens.wiki(page);
  const row = page.locator('.wk-rows .lr').filter({ hasText: 'Release process' });
  await row.hover();
  const more = row.getByRole('button', { name: 'More' });
  await expect(more).toBeVisible();
  const r = (await row.boundingBox())!;
  const m = (await more.boundingBox())!;
  const main = (await page.locator('.wk-main').boundingBox())!;
  const inset = await row.evaluate((n) => parseFloat(getComputedStyle(n).getPropertyValue('--pane-inset')));
  expect(Math.round(r.x)).toBe(Math.round(main.x - inset));
  expect(Math.round(r.width)).toBe(Math.round(main.width + 2 * inset));
  expect(m.x).toBeGreaterThan(r.x);
  expect(m.x + m.width).toBeLessThanOrEqual(r.x + r.width);
  const hover = await row.evaluate((n) => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--list-hover)';
    n.parentElement!.append(probe);
    const c = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return c;
  });
  expect(await row.evaluate((n) => getComputedStyle(n).backgroundColor)).toBe(hover);
  expect(await row.locator('.lr-acts').evaluate((n) => getComputedStyle(n).backgroundColor)).toBe(hover);
  const icon = row.locator('.lr-icon');
  expect(await icon.evaluate((n) => [getComputedStyle(n).backgroundColor, getComputedStyle(n).width].join(' '))).toBe(
    'rgba(0, 0, 0, 0) 16px',
  );
  const i = (await icon.boundingBox())!;
  const l = (await row.locator('.lr-label').boundingBox())!;
  expect(Math.round(l.x - i.x - i.width)).toBe(6);
});

test('editor tabs are underline tabs and the code toolbar buttons carry their names', async ({ page }) => {
  await openCode(page);
  const tab = page.getByRole('tab', { name: /login\.ts/ });
  const line = await tab.evaluate((el) => {
    const s = getComputedStyle(el, '::after');
    return { height: s.height, bottom: s.bottom, radius: getComputedStyle(el).borderRadius };
  });
  expect(line).toEqual({ height: '2px', bottom: '0px', radius: '0px' });
  await expect(page.getByRole('button', { name: 'Show the change side by side' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Word wrap' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.ui-spinner')).toHaveCount(0);
});

// Menu items are 26px and every label starts at one x, also when only some items have an icon (Meetings More).
test('menu items are 26px with labels on one edge', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await codexList(page, 'Meetings', [...wiki, ...tasks, ...meetings]);
  await page.locator('.codex-head').getByRole('button', { name: 'More' }).click();
  const items = page.getByRole('menu').getByRole('menuitem');
  const xs = await items.evaluateAll((els) =>
    els.map((el) => {
      const label = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      const r = document.createRange();
      r.selectNodeContents(label!);
      return [Math.round(r.getBoundingClientRect().left), (el as HTMLElement).offsetHeight];
    }),
  );
  expect(xs.length).toBeGreaterThan(3);
  expect(new Set(xs.map(([x]) => x)).size).toBe(1);
  expect(new Set(xs.map(([, h]) => h))).toEqual(new Set([26]));
});

test('Explorer rows are 22px, the icon sits 6px before the name and test files nest', async ({ page }) => {
  await openExplorer(page);
  const files = page.getByRole('tree', { name: 'Files' });
  const row = files.locator('[data-path="server/src/session/compaction.ts"]');
  expect((await row.boundingBox())!.height).toBe(22);
  const icon = (await row.locator('.lr-icon > .codicon').boundingBox())!;
  const name = (await row.locator('.lr-label').boundingBox())!;
  expect(Math.round(name.x - icon.x - icon.width)).toBe(6);
  await expect(files.locator('[data-path="server/src/session/build.test.ts"]')).toHaveCount(0);
  await files.locator('[data-path="server/src/session/build.ts"] .lr-twistie').click();
  await expect(files.locator('[data-path="server/src/session/build.test.ts"]')).toHaveAttribute('aria-level', '5');
});

// Settings, Usage and MCP put the title, section headers and row labels on one left edge, and the Usage axis names the month.
test('Settings, Usage and MCP share one left edge', async ({ page }) => {
  const left = async (l: Locator) => Math.round((await l.first().boundingBox())!.x);
  await screens.settings(page);
  const edge = await left(page.locator('.page .ph-title'));
  expect(await left(page.locator('.st-group .sh-head'))).toBe(edge);
  expect(await left(page.locator('.fr-label'))).toBe(edge);
  await screens.usage(page);
  expect(await left(page.locator('.page .ph-title'))).toBe(edge);
  expect(await left(page.locator('.usage .sh-head'))).toBe(edge);
  expect(await left(page.locator('.usage-limit-label'))).toBe(edge);
  await expect(page.locator('.usage-axis').first()).toHaveText(/\d+ [A-Z][a-z]{2}.*\d+ [A-Z][a-z]{2}/);
  await screens.mcp(page);
  expect(await left(page.locator('.mcp-bar h2'))).toBe(edge);
  expect(await left(page.locator('.mcp-tr:not(.mcp-th) .c-name'))).toBe(edge);
});

test('wiki shows a search field and claim rows show More only on hover', async ({ page }) => {
  await screens.wiki(page);
  await expect(page.getByRole('textbox', { name: 'Search the wiki' })).toBeVisible();
  await page.locator('.wk-rows .lr').filter({ hasText: 'Release process' }).click();
  const claim = page.locator('.wk-item .lr').filter({ hasText: 'The release owner posts' });
  await page.mouse.move(0, 0);
  await expect(claim.getByRole('button', { name: 'More' })).toBeHidden();
  await claim.hover();
  await expect(claim.getByRole('button', { name: 'More' })).toBeVisible();
  await expect(
    page.locator('.wk-item .lr').filter({ hasText: 'A hotfix' }).getByRole('button', { name: 'Approve' }),
  ).toBeVisible();
});

test('Source control puts the message, title and section chevrons on one edge and every row label on another', async ({
  page,
}) => {
  await screens['source-control'](page);
  const x = (l: Locator) => l.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().x)));
  const title = (await x(page.locator('.scm-head .ph-title')))[0];
  expect(await x(page.locator('.scm-commit textarea'))).toEqual([title]);
  expect(new Set(await x(page.locator('.scm-commit .ui-split, .scm-commit button').first()))).toEqual(new Set([title]));
  expect(new Set(await x(page.locator('.scm .sh:not(.scm-head) .codicon').first()))).toEqual(new Set([title]));
  const labels = await x(page.locator('.scm .lr .lr-label'));
  expect(labels.length).toBeGreaterThan(4);
  expect(new Set(labels).size).toBe(1);
});
