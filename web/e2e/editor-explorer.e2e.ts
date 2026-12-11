import { expect, test } from './test';
import { openExplorer } from './screens';

// The Editor tab (docs/features/editor.md): creating, renaming, deleting and moving files in the Explorer.

test('Explorer creates, renames with an import update, and deletes', async ({ page }) => {
  const disk: Record<string, string> = {
    'src/lib.ts': 'export const one = 1;\n',
    'src/main.ts': "import { one } from './lib';\n",
  };
  const posts: { route: string; body: Record<string, unknown> }[] = [];
  const puts: { path: string; body: string }[] = [];
  await openExplorer(page);
  await page.route(
    (u) => u.pathname === '/api/dir',
    (r) => {
      const dir = new URL(r.request().url()).searchParams.get('path') ?? '';
      if (!dir)
        return r.fulfill({
          json: ['server', 'src', 'README.md'].map((name) => ({ name, dir: !name.includes('.'), hidden: false })),
        });
      if (dir !== 'src') return r.fallback();
      const names = Object.keys(disk)
        .filter((p) => p.startsWith(`${dir}/`))
        .map((p) => p.slice(dir.length + 1));
      return r.fulfill({ json: names.map((name) => ({ name, dir: false, hidden: false })) });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      if (r.request().method() === 'PUT') {
        puts.push({ path, body: r.request().postData() ?? '' });
        disk[path] = r.request().postData() ?? '';
        return r.fulfill({ json: { mtime: 2 } });
      }
      return r.fulfill({ json: { content: disk[path] ?? '', mtime: 1 } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) =>
      r.fulfill({
        json: {
          edits: [{ path: 'src/main.ts', edits: [{ line: 1, col: 22, endLine: 1, endCol: 27, insert: './util' }] }],
        },
      }),
  );
  await page.route(
    (u) => u.pathname.startsWith('/api/fs/'),
    (r) => {
      const route = new URL(r.request().url()).pathname.slice(8);
      const body = r.request().postDataJSON() as Record<string, string>;
      posts.push({ route, body });
      if (route === 'create') disk[body.path] = '';
      if (route === 'rename') {
        disk[body.to] = disk[body.from];
        delete disk[body.from];
      }
      if (route === 'delete') delete disk[body.path];
      return r.fulfill({ json: route === 'delete' ? { trashed: true } : { path: body.path ?? body.to } });
    },
  );
  const tree = page.getByRole('tree', { name: 'Files' });
  await tree.locator('[data-path="README.md"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New Folder...' }).click();
  await page.getByRole('textbox', { name: 'File name' }).fill('src');
  await page.keyboard.press('Enter');
  await tree.locator('[data-path="src"]').click();
  await expect(tree.locator('[data-path="src/lib.ts"]')).toBeVisible();

  await tree.locator('[data-path="src"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New File...' }).click();
  await page.getByRole('textbox', { name: 'File name' }).fill('new.ts');
  await page.keyboard.press('Enter');
  await expect(tree.locator('[data-path="src/new.ts"]')).toBeVisible();

  await tree.locator('[data-path="src/lib.ts"]').click();
  await page.keyboard.press('F2');
  const name = page.getByRole('textbox', { name: 'File name' });
  await expect(name).toHaveValue('lib.ts');
  await name.fill('util.ts');
  await page.keyboard.press('Enter');
  await expect(tree.locator('[data-path="src/util.ts"]')).toBeVisible();
  await expect.poll(() => puts).toEqual([{ path: 'src/main.ts', body: "import { one } from './util';\n" }]);
  await expect(page.locator('.cd-pane .cm-content')).toContainText('export const one');

  await tree.locator('[data-path="src/util.ts"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const ask = page.getByRole('alertdialog', { name: "Delete 'util.ts'?" });
  await ask.getByRole('button', { name: 'Move to Trash' }).click();
  await expect(tree.locator('[data-path="src/util.ts"]')).toBeHidden();
  await expect(page.getByRole('tab', { name: /util\.ts/ })).toHaveCount(0);
  await expect
    .poll(() => posts)
    .toEqual([
      { route: 'create', body: { path: 'src', dir: true } },
      { route: 'create', body: { path: 'src/new.ts', dir: false } },
      { route: 'rename', body: { from: 'src/lib.ts', to: 'src/util.ts' } },
      { route: 'delete', body: { path: 'src/util.ts' } },
    ]);
});

test('Explorer drag and drop moves a file into a folder and updates its importer', async ({ page }) => {
  const disk: Record<string, string> = {
    'src/lib.ts': 'export const one = 1;\n',
    'src/main.ts': "import { one } from './lib';\n",
    'src/util/two.ts': 'export const two = 2;\n',
  };
  const renames: unknown[] = [];
  const puts: { path: string; body: string }[] = [];
  await openExplorer(page);
  await page.route(
    (u) => u.pathname === '/api/dir',
    (r) => {
      const dir = new URL(r.request().url()).searchParams.get('path') ?? '';
      const under = Object.keys(disk).filter((p) => p.startsWith(dir ? `${dir}/` : ''));
      const names = [...new Set(under.map((p) => p.slice(dir ? dir.length + 1 : 0).split('/')[0]))];
      const isDir = (n: string) => under.some((p) => p.startsWith(dir ? `${dir}/${n}/` : `${n}/`));
      return r.fulfill({ json: names.map((name) => ({ name, dir: isDir(name), hidden: false })) });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      if (r.request().method() === 'PUT') {
        puts.push({ path, body: r.request().postData() ?? '' });
        disk[path] = r.request().postData() ?? '';
        return r.fulfill({ json: { mtime: 2 } });
      }
      return r.fulfill({ json: { content: disk[path] ?? '', mtime: 1 } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) =>
      r.fulfill({
        json: {
          edits: [{ path: 'src/main.ts', edits: [{ line: 1, col: 22, endLine: 1, endCol: 27, insert: './util/lib' }] }],
        },
      }),
  );
  await page.route(
    (u) => u.pathname === '/api/fs/rename',
    (r) => {
      const body = r.request().postDataJSON() as { from: string; to: string };
      renames.push(body);
      disk[body.to] = disk[body.from];
      delete disk[body.from];
      return r.fulfill({ json: { path: body.to } });
    },
  );
  const tree = page.getByRole('tree', { name: 'Files' });
  await page.locator('.explorer .sh', { hasText: 'Files' }).hover();
  await page.locator('.explorer .sh', { hasText: 'Files' }).getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Refresh Explorer' }).click();
  await tree.locator('[data-path="src"]').click();
  await tree.locator('[data-path="src/lib.ts"]').dragTo(tree.locator('[data-path="src/util"]'));
  await expect(tree.locator('[data-path="src/util/lib.ts"]')).toBeVisible();
  await expect.poll(() => renames).toEqual([{ from: 'src/lib.ts', to: 'src/util/lib.ts' }]);
  await expect.poll(() => puts).toEqual([{ path: 'src/main.ts', body: "import { one } from './util/lib';\n" }]);

  await tree.locator('[data-path="src/util"]').dragTo(tree.locator('[data-path="src/util/two.ts"]'));
  expect(renames).toHaveLength(1);
});
