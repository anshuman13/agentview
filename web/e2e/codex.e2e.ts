import { expect, test } from '@playwright/test';

// Codex pages show the area tile in their header; chat and ops pages never do.

for (const scheme of ['light', 'dark'] as const) {
  test(`Codex area tiles in ${scheme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the list nav is a drawer on the phone');
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
    for (const name of ['Overview', 'Tasks', 'Meetings', 'Wiki', 'Jobs', 'Goals']) {
      await page.getByRole('button', { name, exact: true }).first().click();
      const tile = page.locator('.codex-head .codex-tile');
      await expect(tile, name).toBeVisible();
      const [fg, bg] = await tile.evaluate((n) => [getComputedStyle(n).color, getComputedStyle(n).backgroundColor]);
      expect(fg, name).not.toBe(bg);
      expect(bg, name).not.toBe('rgba(0, 0, 0, 0)');
    }
    await page.getByRole('button', { name: 'Search', exact: true }).first().click();
    await expect(page.getByRole('searchbox', { name: 'Search everything' })).toBeFocused();
    await expect(page.locator('.codex-head [role=heading]')).toHaveText('Goals');
  });
}

test('chat and ops pages have no area tile', async ({ page }) => {
  await page.goto('/?chat=c1');
  await expect(page.locator('.brief .tr-user').first()).toBeVisible();
  await expect(page.locator('.codex-tile:visible')).toHaveCount(0);
  await page.goto('/?page=mcp');
  await expect(page.locator('.page-mcp')).toBeVisible();
  await expect(page.locator('.codex-tile:visible, .ui-empty-icon.tint:visible')).toHaveCount(0);
});

test('Travel and Finance page heroes show their area tile', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the page hero is hidden on the phone');
  for (const id of ['travel', 'finance']) {
    await page.goto(`/?page=${id}`);
    const tile = page.locator(`.page-${id} .page-hero .codex-tile`);
    await expect(tile, id).toBeVisible();
    expect(await tile.evaluate((n) => getComputedStyle(n).backgroundColor), id).not.toBe('rgba(0, 0, 0, 0)');
  }
});

test('Lists nav tints area icons only', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the list nav is a drawer on the phone');
  await page.goto('/?view=assistant');
  const color = (name: string) => page.getByRole('button', { name, exact: true }).first().locator('.icon').evaluate((n) => getComputedStyle(n).color);
  const fg = await page.getByRole('button', { name: 'Search', exact: true }).first().evaluate((n) => getComputedStyle(n).color);
  expect(await color('Search')).toBe(fg);
  for (const name of ['Overview', 'Tasks', 'Meetings', 'Wiki', 'Jobs', 'Goals']) expect(await color(name), name).not.toBe(fg);
});

// Meetings search for one query: a title hit (bold), a notes-only hit and a transcript-only meeting showing the said text in place of the meta.
const now = Date.now();
const meeting = (id: string, fields: Record<string, unknown>) => ({ table: 'meetings', id, profile: 'work', updated_at: now - 3_600_000, version: 1, deleted: false, field_times: {}, fields });
const meetings = [
  meeting('m1', { title: 'Rollout review with the store operations team', starts_at: now - 2 * 86_400_000, ends_at: now - 2 * 86_400_000 + 3_600_000 }),
  meeting('m3', { title: 'Payments sync', starts_at: now - 3 * 86_400_000, ends_at: now - 3 * 86_400_000 + 3_600_000, notes: 'Pause the rollout until the card terminals are updated.' }),
  meeting('m2', { title: 'Platform weekly', starts_at: now - 5 * 86_400_000, ends_at: now - 5 * 86_400_000 + 3_600_000 }),
  meeting('m4', { title: 'Hiring plan', starts_at: now - 6 * 86_400_000, ends_at: now - 6 * 86_400_000 + 3_600_000 }),
];

for (const scheme of ['light', 'dark'] as const) {
  test(`Meetings search in ${scheme}`, async ({ page }, info) => {
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: meetings } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    if (info.project.name === 'phone') await page.getByRole('button', { name: 'Lists' }).first().click();
    await page.getByRole('button', { name: 'Meetings', exact: true }).first().click();
    await page.getByRole('textbox', { name: 'Search meetings' }).fill('rollout');
    const rows = page.locator('.mt-page-list .as-group > *');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('Rollout review');
    await expect(rows.nth(1)).toContainText('Payments sync');
    await expect(rows.nth(2)).toContainText('so the rollout goes to ten percent');
    const bold = (n: number) => rows.nth(n).locator('b').evaluateAll((bs) => bs.map((b) => b.textContent).join(''));
    expect(await bold(0)).toBe('Rollout');
    expect(await bold(1)).toBe('');
    expect(await bold(2)).toBe('rollout');
    for (const row of await rows.all()) {
      const [scrollW, clientW] = await row.evaluate((n) => [n.scrollWidth, n.clientWidth]);
      expect(scrollW).toBeLessThanOrEqual(clientW + 1);
    }
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`meetings-search-${scheme}.png`) });
  });
}

// Meeting page: an overdue open action shows the red "Overdue" pill, never "Late".
const overdueAction = { table: 'items', id: 'ma1', profile: 'work', updated_at: now - 3_600_000, version: 1, deleted: false, field_times: {}, fields: { title: 'Send the rollout plan to the stores', status: 'open', at: now - 86_400_000, meeting_id: 'm1' } };

for (const scheme of ['light', 'dark'] as const) {
  test(`Meeting page overdue action in ${scheme}`, async ({ page }, info) => {
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: [...meetings, overdueAction] } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    if (info.project.name === 'phone') await page.getByRole('button', { name: 'Lists' }).first().click();
    await page.getByRole('button', { name: 'Meetings', exact: true }).first().click();
    await page.locator('.mt-page-list .as-group > *').filter({ hasText: 'Rollout review' }).first().click();
    const action = page.locator('.mt-act').filter({ hasText: 'Send the rollout plan' });
    await expect(action.locator('.badge.late')).toHaveText('Overdue');
    await expect(action).not.toContainText('Late');
    const [scrollW, clientW] = await action.evaluate((n) => [n.scrollWidth, n.clientWidth]);
    expect(scrollW).toBeLessThanOrEqual(clientW + 1);
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`meeting-overdue-${scheme}.png`) });
  });
}

// Wiki search for one query: the title hit first and bold, then the newer summary-only hit with its marked snippet, then claims.
const wikiRow = (table: string, id: string, updated: number, fields: Record<string, unknown>) => ({ table, id, profile: 'work', updated_at: updated, version: 1, deleted: false, field_times: {}, fields });
const wiki = [
  wikiRow('pages', 'w1', now - 5 * 86_400_000, { title: 'Rollout plan', section: 'Projects', summary: 'Stages, owners and dates for the store launch.' }),
  wikiRow('pages', 'w2', now - 3_600_000, { title: 'Payments', section: 'Projects', summary: 'How the card terminals take payments, and when the rollout reaches each store.' }),
  wikiRow('facts', 'wf1', now, { text: 'As of 1 Dec 2026 the rollout starts with ten percent of the stores.', page_id: 'w1', heading: 'Plan', state: 'live', at: now - 86_400_000 }),
];

for (const scheme of ['light', 'dark'] as const) {
  test(`Wiki search in ${scheme}`, async ({ page }, info) => {
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: wiki } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    if (info.project.name === 'phone') await page.getByRole('button', { name: 'Lists' }).first().click();
    await page.getByRole('button', { name: 'Wiki', exact: true }).first().click();
    await page.getByRole('textbox', { name: 'Search the wiki' }).fill('rollout');
    const cards = page.locator('.wk-cards .wk-card');
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0)).toContainText('Rollout plan');
    await expect(cards.nth(1)).toContainText('Payments');
    const bold = (l: ReturnType<typeof page.locator>) => l.locator('b').evaluateAll((bs) => bs.map((b) => b.textContent).join(''));
    expect(await bold(cards.nth(0).locator('.wk-card-title'))).toBe('Rollout');
    expect(await bold(cards.nth(0).locator('.wk-card-summary'))).toBe('');
    expect(await bold(cards.nth(1).locator('.wk-card-title'))).toBe('');
    expect(await bold(cards.nth(1).locator('.wk-card-summary'))).toBe('rollout');
    const claim = page.locator('.wk-main .ui-group .ui-row-title').filter({ hasText: 'ten percent' });
    expect(await bold(claim)).toBe('rollout');
    for (const card of await cards.all()) {
      const [scrollW, clientW] = await card.evaluate((n) => [n.scrollWidth, n.clientWidth]);
      expect(scrollW).toBeLessThanOrEqual(clientW + 1);
    }
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`wiki-search-${scheme}.png`) });
  });
}

// Tasks week strip: 7 cells in one row with task and meeting counts; a tap on a day with tasks scrolls to its group.
const stripNoon = new Date();
stripNoon.setHours(12, 0, 0, 0);
const stripDay = (n: number) => new Date(stripNoon).setHours(24 * n, 0, 0, 0);
const stripRow = (table: string, id: string, fields: Record<string, unknown>) => ({ table, id, profile: 'work', updated_at: stripDay(0), version: 1, deleted: false, field_times: {}, fields });
const stripChanges = [
  ...Array.from({ length: 6 }, (_, i) => stripRow('items', `s${i}`, { title: `Today task ${i + 1}`, status: 'open', at: stripDay(0) + (13 + i) * 600_000 })),
  ...Array.from({ length: 3 }, (_, i) => stripRow('items', `f${i}`, { title: `Later task ${i + 1}`, status: 'open', at: stripDay(5) + (10 + i) * 3_600_000 })),
  stripRow('meetings', 'sm1', { title: 'Platform weekly', starts_at: stripDay(0) + 15 * 3_600_000, ends_at: stripDay(0) + 16 * 3_600_000 }),
  stripRow('meetings', 'sm2', { title: 'Design review', starts_at: stripDay(2) + 10 * 3_600_000, ends_at: stripDay(2) + 11 * 3_600_000 }),
];
const boardChanges = [...stripChanges, stripRow('items', 'o1', { title: 'Send the quarterly budget numbers to finance', status: 'open', at: stripDay(-1) + 10 * 3_600_000 })];

for (const scheme of ['light', 'dark'] as const) {
  test(`Tasks week strip in ${scheme}`, async ({ page }, info) => {
    await page.clock.install({ time: stripNoon });
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: stripChanges } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    if (info.project.name === 'phone') await page.getByRole('button', { name: 'Lists' }).first().click();
    await page.getByRole('button', { name: /^Tasks( \d+)?$/ }).first().click();
    const cells = page.locator('.tk-strip-cell');
    await expect(cells).toHaveCount(7);
    await expect(cells.nth(0)).toContainText('Today');
    await expect(cells.nth(0).getByLabel('6 tasks')).toBeVisible();
    await expect(cells.nth(0).getByLabel('1 meetings')).toBeVisible();
    await expect(cells.nth(2).getByLabel('1 meetings')).toBeVisible();
    await expect(cells.nth(2).getByLabel(/tasks/)).toHaveCount(0);
    await expect(cells.nth(5).getByLabel('3 tasks')).toBeVisible();
    const tops = await cells.evaluateAll((cs) => cs.map((c) => c.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);
    const [scrollW, clientW] = await page.locator('.tk-strip').evaluate((n) => [n.scrollWidth, n.clientWidth]);
    expect(scrollW).toBeLessThanOrEqual(clientW + 1);
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`tasks-strip-${scheme}.png`) });
    await cells.nth(5).click();
    await expect(page.getByText('Later task 3')).toBeInViewport();
  });
}

// Tasks board: More > Board view shows 7 day columns with the same tasks and meetings, kept after a reload; List view brings the list back.
for (const scheme of ['light', 'dark'] as const) {
  test(`Tasks board view in ${scheme}`, async ({ page }, info) => {
    await page.clock.install({ time: stripNoon });
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: boardChanges } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    const openTasks = async () => {
      if (info.project.name === 'phone') await page.getByRole('button', { name: 'Lists' }).first().click();
      await page.getByRole('button', { name: /^Tasks( \d+)?$/ }).first().click();
    };
    await openTasks();
    await page.locator('.codex-head').getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Board view' }).click();
    const cols = page.locator('.tk-col');
    await expect(cols).toHaveCount(7);
    await expect(page.locator('.tk-strip')).toHaveCount(0);
    await expect(cols.nth(0)).toContainText('Today task 6');
    await expect(cols.nth(0)).toContainText('Platform weekly');
    await expect(cols.nth(2)).toContainText('Design review');
    await expect(cols.nth(5)).toContainText('Later task 1');
    await expect(cols.nth(1)).toContainText('Nothing planned');
    const rowIn = (text: string) => cols.nth(0).locator('.tk-row').filter({ hasText: text });
    const lateTitle = await rowIn('quarterly budget').locator('.ui-row-title').boundingBox();
    const plainTitle = await rowIn('Today task 6').locator('.ui-row-title').boundingBox();
    const overdue = rowIn('quarterly budget').locator('.badge.late');
    await expect(overdue).toHaveText('Overdue');
    const badge = await overdue.boundingBox();
    const oneLine = await page.evaluate(() => { const b = document.createElement('span'); b.className = 'badge late'; b.textContent = 'Late'; document.body.append(b); const h = b.getBoundingClientRect().height; b.remove(); return h; });
    expect(badge!.height).toBeCloseTo(oneLine, 0);
    expect(Math.abs(lateTitle!.width - plainTitle!.width)).toBeLessThanOrEqual(2);
    expect(badge!.y).toBeGreaterThanOrEqual(lateTitle!.y + lateTitle!.height);
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`tasks-board-${scheme}.png`) });
    await page.goto('/?view=assistant');
    await openTasks();
    await expect(cols).toHaveCount(7);
    await page.locator('.codex-head').getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'List view' }).click();
    await expect(cols).toHaveCount(0);
    await expect(page.locator('.tk-strip-cell')).toHaveCount(7);
  });
}
