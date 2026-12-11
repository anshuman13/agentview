import { expect, test } from './test';
import { openExplorer } from './screens';

// The Editor tab (docs/features/editor.md): the file view is editable at once and keeps unsaved text per file.

const files: Record<string, string> = {
  'server/src/session/compaction.ts': 'export const limit = 10;\n',
  'server/src/session/chatMentions.ts': 'export const mentions = [];\n',
};

test('unsaved text survives switching files and is saved on close', async ({ page }) => {
  const puts: { path: string; body: string }[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      if (r.request().method() === 'PUT') {
        puts.push({ path, body: r.request().postData() ?? '' });
        return r.fulfill({ json: { mtime: 2 } });
      }
      return r.fulfill({ json: { content: files[path] ?? '', mtime: 1 } });
    },
  );
  await openExplorer(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  const content = page.locator('.cd-pane .cm-content');
  const editors = page.getByRole('list', { name: 'Open editors' }).or(page.locator('.ex-editors'));

  await tree.locator('[data-path="server/src/session/compaction.ts"]').click();
  await expect(content).toContainText('limit = 10');
  await content.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('// typed');
  await expect(content).toContainText('// typed');
  const row = editors.locator('[data-path="server/src/session/compaction.ts"]');
  await expect(row.getByRole('img', { name: 'Unsaved changes' })).toBeVisible();

  await tree.locator('[data-path="server/src/session/chatMentions.ts"]').click();
  await expect(content).toContainText('mentions = []');
  await expect(content).not.toContainText('// typed');

  await tree.locator('[data-path="server/src/session/compaction.ts"]').click();
  await expect(content).toContainText('// typed');
  await expect(row.getByRole('img', { name: 'Unsaved changes' })).toBeVisible();

  await row.hover();
  await row.getByRole('button', { name: 'Close compaction.ts' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Save the changes to compaction.ts?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(ask).toBeHidden();
  expect(puts).toEqual([{ path: 'server/src/session/compaction.ts', body: 'export const limit = 10;\n// typed' }]);
  await expect(row).toBeHidden();
});
