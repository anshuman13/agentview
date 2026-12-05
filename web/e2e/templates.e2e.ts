import { expect, test } from '@playwright/test';

// The Page templates guide renders list, detail, settings and sheet from the real components; each is captured at desktop and phone width.

for (const scheme of ['light', 'dark'] as const) {
  test(`Page templates in ${scheme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/design/templates');
    for (const name of ['list', 'detail', 'settings', 'sheet']) {
      const template = page.locator(`[data-template="${name}"]`);
      await expect(template).toBeVisible();
      const box = (await template.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(info.project.use.viewport!.width + 1);
      await template.scrollIntoViewIfNeeded();
      await template.screenshot({ path: info.outputPath(`template-${name}-${scheme}.png`) });
    }
    await expect(page.locator('[data-template="list"]').getByText('Show all 8')).toBeVisible();
  });
}
