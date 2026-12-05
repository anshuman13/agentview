import { expect, test } from '@playwright/test';

// Search page scope chips: counts per kind, a scope shows only its group, Show all picks the scope.

const now = Date.now();
const task = (i: number, status: string) => ({
  table: 'items', id: `t${i}`, profile: 'work', updated_at: now - i * 60_000, version: i + 1, deleted: false, field_times: {},
  fields: { title: `Ship release ${i}`, text: 'Check the release notes', status, at: status === 'open' ? now + i * 3_600_000 : null },
});

for (const scheme of ['light', 'dark'] as const) {
  test(`Search scopes in ${scheme}`, async ({ page }, info) => {
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 20, changes: Array.from({ length: 12 }, (_, i) => task(i, i < 6 ? 'open' : i < 9 ? 'note' : 'done')) } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    if (info.project.name === 'phone') await page.getByRole('button', { name: 'Lists' }).first().click();
    await page.getByRole('button', { name: 'Search', exact: true }).first().click();
    await page.getByRole('searchbox', { name: 'Search' }).fill('ship');
    const tasks = page.getByRole('group', { name: 'Search scope' }).getByRole('button', { name: /^Tasks/ });
    await expect(tasks).toContainText('12');
    await expect(page.getByRole('group', { name: 'Search scope' }).getByRole('button', { name: /^Jobs/ })).toHaveCount(0);
    await expect(page.locator('.sr-hits .ui-row')).toHaveCount(5);
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`search-all-${scheme}.png`) });
    await page.getByRole('button', { name: 'Show all 12' }).click();
    await expect(tasks).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.sr-hits .ui-row')).toHaveCount(12);
    await page.screenshot({ path: info.outputPath(`search-tasks-${scheme}.png`) });
    await page.getByRole('searchbox', { name: 'Search' }).fill('');
    await page.getByRole('searchbox', { name: 'Search' }).fill('ship');
    await expect(page.getByRole('group', { name: 'Search scope' }).getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`Search filter chips under the scopes in ${scheme}`, async ({ page }, info) => {
    const vet = (i: number) => ({ ...task(20 + i, 'open'), id: `v${i}`, fields: { title: `Book the vet visit ${i}`, text: '', status: i < 2 ? 'open' : 'note', at: null } });
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 20, changes: [task(0, 'open'), vet(0), vet(1), vet(2)] } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    if (info.project.name === 'phone') await page.getByRole('button', { name: 'Lists' }).first().click();
    await page.getByRole('button', { name: 'Search', exact: true }).first().click();
    await page.getByRole('searchbox', { name: 'Search' }).fill('vet');
    const tasks = page.getByRole('group', { name: 'Search scope' }).getByRole('button', { name: /^Tasks/ });
    await expect(tasks).toContainText('3');
    const open = page.getByRole('group', { name: 'Filters' }).getByRole('button', { name: 'Open' });
    await open.click();
    await expect(open).toHaveAttribute('aria-pressed', 'true');
    await expect(tasks).toContainText('2');
    await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue('vet is:open');
    await page.waitForTimeout(300);
    await page.screenshot({ path: info.outputPath(`search-filter-chips-${scheme}.png`) });
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`Search start state in ${scheme}`, async ({ page }, info) => {
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 20, changes: [task(0, 'open'), task(1, 'note'), task(2, 'done')] } }));
    await page.addInitScript(() => localStorage.setItem('codex:search:recent', JSON.stringify({ queries: ['ship is:open', 'release @lena', 'rollout plan'], opened: ['task:work:t0', 'task:work:gone', 'task:work:t1', 'task:work:t2'] })));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    if (info.project.name === 'phone') await page.getByRole('button', { name: 'Lists' }).first().click();
    await page.getByRole('button', { name: 'Search', exact: true }).first().click();
    await expect(page.getByText('Recent searches')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Filters' }).getByRole('button')).toHaveCount(8);
    await expect(page.locator('.sr-hits .ui-row')).toHaveCount(6);
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`search-start-${scheme}.png`) });
    await page.getByRole('button', { name: 'rollout plan' }).click();
    await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue('rollout plan');
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`Tasks search chips in ${scheme}`, async ({ page }, info) => {
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 20, changes: Array.from({ length: 6 }, (_, i) => task(i, i < 4 ? 'open' : i < 5 ? 'note' : 'done')) } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    if (info.project.name === 'phone') await page.getByRole('button', { name: 'Lists' }).first().click();
    await page.getByRole('button', { name: /^Tasks/ }).first().click();
    await page.locator('.codex-head').getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Search tasks' }).click();
    const field = page.getByRole('textbox', { name: 'Search tasks' });
    await field.fill('ship');
    const open = page.getByRole('group', { name: 'Filters' }).getByRole('button', { name: 'Open' });
    await open.click();
    await expect(field).toHaveValue('ship is:open');
    await expect(open).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Search everything for "ship is:open"')).toBeVisible();
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`tasks-chips-${scheme}.png`) });
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`Tasks search recent searches in ${scheme}`, async ({ page }, info) => {
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 20, changes: Array.from({ length: 4 }, (_, i) => task(i, 'open')) } }));
    await page.addInitScript(() => localStorage.setItem('codex:search:recent', JSON.stringify({ queries: ['ship is:open', 'release @lena', 'rollout plan'], opened: [] })));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    if (info.project.name === 'phone') await page.getByRole('button', { name: 'Lists' }).first().click();
    await page.getByRole('button', { name: /^Tasks/ }).first().click();
    await page.locator('.codex-head').getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Search tasks' }).click();
    await expect(page.getByText('Recent searches')).toBeVisible();
    await expect(page.locator('.sr-hits .ui-row')).toHaveCount(3);
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`tasks-recent-${scheme}.png`) });
    await page.getByRole('button', { name: 'ship is:open' }).click();
    await expect(page.getByRole('textbox', { name: 'Search tasks' })).toHaveValue('ship is:open');
    await expect(page.getByText('Recent searches')).toHaveCount(0);
    const field = page.getByRole('textbox', { name: 'Search tasks' });
    await field.fill('');
    await expect(page.getByText('Recent searches')).toBeVisible();
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(page.getByText('Recent searches')).toHaveCount(0);
    await expect(field).toBeFocused();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('codex:search:recent') ?? '{}').queries)).toEqual([]);
  });
}

test('Titleless task reads its first text line in Search and the palette', async ({ page }, info) => {
  const titleless = { ...task(0, 'open'), id: 'tn', fields: { title: '', text: '\nShip the store rollout checklist\nAsk Lena first', status: 'open', at: null } };
  await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 20, changes: [titleless, task(1, 'open')] } }));
  await page.goto('/?view=assistant');
  if (info.project.name === 'phone') await page.getByRole('button', { name: 'Lists' }).first().click();
  await page.getByRole('button', { name: 'Search', exact: true }).first().click();
  await page.getByRole('searchbox', { name: 'Search' }).fill('checklist');
  await expect(page.locator('.sr-hits .ui-row')).toHaveCount(1);
  await expect(page.locator('.sr-hits .ui-row').first()).toContainText('Ship the store rollout checklist');
  await expect(page.locator('.sr-hits .ui-row').first()).not.toContainText('Untitled');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
    await expect(palette).toBeVisible({ timeout: 500 });
  }).toPass();
  await palette.getByRole('textbox').fill('checklist');
  await expect(palette.locator('.palette-item').filter({ hasText: 'Ship the store rollout checklist' }).first()).toBeVisible();
  await expect(palette.getByText('Untitled')).toHaveCount(0);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`Header search layer in ${scheme}`, async ({ page }, info) => {
    test.skip(info.project.name === 'phone', 'the phone keeps the Search page');
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 20, changes: Array.from({ length: 12 }, (_, i) => task(i, i < 6 ? 'open' : i < 9 ? 'note' : 'done')) } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    await page.getByRole('button', { name: 'Tasks' }).first().click();
    const field = page.getByRole('searchbox', { name: 'Search everything' });
    await field.click();
    await expect(page.locator('.hs-layer .task-chips')).toBeVisible();
    await field.fill('ship');
    await expect(page.locator('.hs-layer').getByRole('group', { name: 'Search scope' }).getByRole('button', { name: /^Tasks/ })).toContainText('12');
    await page.waitForTimeout(300);
    await page.screenshot({ path: info.outputPath(`head-search-${scheme}.png`) });
    await field.press('Escape');
    await expect(page.locator('.hs-layer')).toHaveCount(0);
    await expect(field).toHaveValue('');
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`Header search for vet and palette See all in ${scheme}`, async ({ page }, info) => {
    const vet = (i: number) => ({ ...task(20 + i, 'open'), id: `v${i}`, fields: { title: `Book the vet visit ${i}`, text: '', status: i < 2 ? 'open' : 'note', at: null } });
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 20, changes: [task(0, 'open'), vet(0), vet(1), vet(2)] } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    if (info.project.name === 'phone') {
      await expect(page.getByRole('searchbox', { name: 'Search everything' })).toBeHidden();
      await page.screenshot({ path: info.outputPath(`head-search-phone-${scheme}.png`) });
      return;
    }
    await page.getByRole('button', { name: 'Tasks' }).first().click();
    const field = page.getByRole('searchbox', { name: 'Search everything' });
    await field.fill('vet');
    const layer = page.locator('.hs-layer');
    await expect(layer.getByRole('group', { name: 'Search scope' }).getByRole('button', { name: /^All/ })).toContainText('3');
    await expect(layer.locator('.sr-hits .ui-row')).toHaveCount(3);
    await expect(layer.locator('.task-chips')).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: info.outputPath(`head-search-vet-${scheme}.png`) });
    await field.press('Escape');
    await expect(layer).toHaveCount(0);
    await expect(page.locator('.codex-head').getByText('Tasks').first()).toBeVisible();
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
      await expect(palette).toBeVisible({ timeout: 500 });
    }).toPass();
    await palette.getByRole('textbox').fill('vet');
    await palette.getByText('See all 3 results').click();
    await expect(field).toHaveValue('vet');
    await expect(field).toBeFocused();
    await expect(layer.locator('.sr-hits .ui-row')).toHaveCount(3);
  });
}
