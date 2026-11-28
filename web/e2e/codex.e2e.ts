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
    await expect(page.locator('.codex-tile')).toHaveCount(0);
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
