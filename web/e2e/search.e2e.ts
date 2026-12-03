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
    const tasks = page.getByRole('tab', { name: /^Tasks/ });
    await expect(tasks).toContainText('12');
    await expect(page.getByRole('tab', { name: /^Jobs/ })).toHaveCount(0);
    await expect(page.locator('.sr-hits .ui-row')).toHaveCount(5);
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`search-all-${scheme}.png`) });
    await page.getByRole('button', { name: 'Show all 12' }).click();
    await expect(tasks).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.sr-hits .ui-row')).toHaveCount(12);
    await page.screenshot({ path: info.outputPath(`search-tasks-${scheme}.png`) });
    await page.getByRole('searchbox', { name: 'Search' }).fill('');
    await page.getByRole('searchbox', { name: 'Search' }).fill('ship');
    await expect(page.getByRole('tab', { name: /^All/ })).toHaveAttribute('aria-selected', 'true');
  });
}
