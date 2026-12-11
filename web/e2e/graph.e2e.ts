import { expect, test } from './test';
import { screens } from './screens';

// The Source Control commit graph on the stub: columns, a merge, background stats and windowed paging.
test('the commit graph shows lanes, refs, author, subject, age, sha and changes', async ({ page }, info) => {
  await screens['source-control-graph'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  await expect(graph.locator('.graph-work')).toContainText('+2');
  const merge = graph.locator('.graph-row').filter({ hasText: 'Merge branch feature/search into main' });
  await expect(merge.locator('.graph-ref')).toHaveText(['main', 'origin/main', 'origin/fix-login']);
  await expect(merge.locator('.graph-sha')).toHaveText('e1e1e1e');
  await expect(merge.locator('.graph-age')).toHaveText('1d');
  await expect(merge.getByRole('img', { name: 'Linus' })).toHaveText('LI');
  const head = graph.locator('.graph-ref.head');
  await expect(head).toContainText('fix-login');
  await expect(head.locator('.graph-ab')).toHaveText('2');
  await expect(merge.locator('.graph-stat')).toContainText('+');
  await page.screenshot({ path: info.outputPath('graph.png') });
});

test('the commit graph pages in 1000 commits and keeps under 100 rows in the DOM', async ({ page }) => {
  await screens['source-control'](page);
  const box = page.locator('.graph-scroll');
  const last = page.getByRole('treeitem', { name: /^Change number 1,/ });
  await expect(async () => {
    await box.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(last).toBeVisible({ timeout: 300 });
  }).toPass({ timeout: 10_000 });
  expect(await page.locator('.graph-row').count()).toBeLessThan(100);
});
