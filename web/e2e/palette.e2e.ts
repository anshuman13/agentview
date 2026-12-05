import { expect, test } from '@playwright/test';

// Palette rows for one query: task, task and meeting found outside the title (marked snippet), meeting, transcript hit, wiki page, claim and job, on All and Meetings.

const now = Date.now();
const row = (table: string, id: string, fields: Record<string, unknown>) => ({ table, id, profile: 'work', updated_at: now - 3_600_000, version: 1, deleted: false, field_times: {}, fields });
const changes = [
  row('items', 't1', { title: 'Write the rollout plan for the payments API', status: 'open', at: now + 26 * 3_600_000 }),
  row('meetings', 'm1', { title: 'Rollout review with the store operations team', starts_at: now + 2 * 3_600_000, ends_at: now + 3 * 3_600_000 }),
  row('items', 't2', { title: 'Call the store managers', status: 'open', text: 'Ask each store manager when the rollout fits their week' }),
  row('meetings', 'm3', { title: 'Payments sync', starts_at: now - 26 * 3_600_000, ends_at: now - 25 * 3_600_000, summary: 'Agreed to pause the rollout until the card terminals are updated.' }),
  row('meetings', 'm2', { title: 'Platform weekly', starts_at: now - 50 * 3_600_000, ends_at: now - 49 * 3_600_000 }),
  row('pages', 'p1', { title: 'Payments rollout', section: 'Projects', summary: 'How the payments API reaches the stores' }),
  row('facts', 'f1', { text: 'As of 1 Dec 2026 the payments rollout runs in three stages and starts with ten percent of the stores (PAY-212).', page_id: 'p1', heading: 'Plan', state: 'live', at: now - 86_400_000 }),
  row('jobs', 'j1', { name: 'Weekly rollout status to the platform channel', schedule: 'weekly mon 09:00', prompt: 'Sum up the rollout', enabled: 1 }),
];

for (const scheme of ['light', 'dark'] as const) {
  test(`Palette rows in ${scheme}`, async ({ page }, info) => {
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
      await expect(palette).toBeVisible({ timeout: 500 });
    }).toPass();
    await palette.getByRole('textbox').fill('rollout');
    await expect(palette.getByText('Transcript · Work', { exact: false })).toBeVisible();
    await expect(palette.getByText('Weekly rollout status', { exact: false })).toBeVisible();
    await expect(palette.getByText('As of 1 Dec 2026', { exact: false })).toBeVisible();
    await expect(palette.getByText('when the rollout fits', { exact: false })).toBeVisible();
    await expect(palette.getByText('pause the rollout', { exact: false })).toBeVisible();
    await expect(palette.locator('.palette-item .palette-group')).toHaveCount(1);
    if (info.project.name === 'phone') await expect(palette.locator('.palette-item .palette-group')).toBeHidden();
    await page.waitForTimeout(300);
    await page.screenshot({ path: info.outputPath(`palette-all-${scheme}.png`) });
    const tabs = palette.getByRole('group', { name: 'Type' });
    const box = (await tabs.boundingBox())!;
    expect(await tabs.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(palette.getByRole('button', { name: 'Commands', exact: true })).toBeInViewport({ ratio: 1 });
    expect(box.height).toBeLessThan(48);
    await palette.getByRole('button', { name: 'Meetings', exact: true }).click();
    await expect(palette.getByText('Transcript · Work', { exact: false })).toBeVisible();
    await expect(palette.getByText('Weekly rollout status', { exact: false })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`palette-meetings-${scheme}.png`) });
  });
}

test('A palette open with a query lands in the Search start state', async ({ page }, info) => {
  await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes } }));
  await page.goto('/?view=assistant');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
    await expect(palette).toBeVisible({ timeout: 500 });
  }).toPass();
  await palette.getByRole('textbox').fill('payments api');
  await palette.locator('.palette-item').filter({ hasText: 'Write the rollout plan' }).first().click();
  await expect(palette).toBeHidden();
  await page.goto('/?view=assistant');
  if (info.project.name === 'phone') await page.getByRole('button', { name: 'Lists' }).first().click();
  await page.getByRole('button', { name: 'Search', exact: true }).first().click();
  await expect(page.getByText('Recent searches')).toBeVisible();
  await expect(page.getByRole('button', { name: 'payments api', exact: true })).toBeVisible();
  await expect(page.getByText('Recently opened')).toBeVisible();
  await expect(page.locator('.sr-hits .ui-row').filter({ hasText: 'Write the rollout plan for the payments API' })).toHaveCount(1);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`Blank palette lists recent searches in ${scheme}`, async ({ page }, info) => {
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes } }));
    await page.addInitScript(() => localStorage.setItem('codex:search:recent', JSON.stringify({ queries: ['payments is:open', 'rollout'], opened: ['task:work:t1'] })));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
      await expect(palette).toBeVisible({ timeout: 500 });
    }).toPass();
    const rows = palette.locator('.palette-item');
    await expect(rows.nth(0)).toContainText('payments is:open');
    await expect(rows.nth(0).locator('.sr-tok')).toHaveText('is:open');
    await expect(rows.nth(2)).toContainText('Write the rollout plan');
    await page.waitForTimeout(300);
    await page.screenshot({ path: info.outputPath(`palette-recent-${scheme}.png`) });
    await palette.getByRole('button', { name: 'Tasks', exact: true }).click();
    await expect(palette.getByText('payments is:open')).toHaveCount(0);
    await palette.getByRole('button', { name: 'All', exact: true }).click();
    await palette.getByRole('textbox').press('Enter');
    await expect(palette.getByRole('textbox')).toHaveValue('payments is:open');
    await expect(palette.getByText('Recent searches')).toHaveCount(0);
    await palette.getByRole('textbox').fill('');
    await palette.getByRole('button', { name: 'Clear' }).click();
    await expect(palette.getByText('payments is:open')).toHaveCount(0);
    await expect(rows.nth(0)).toContainText('Write the rollout plan');
    await expect(palette.getByRole('textbox')).toBeFocused();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('codex:search:recent')!).opened)).toEqual(['task:work:t1']);
  });
}
