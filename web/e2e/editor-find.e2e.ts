import { expect, test } from './test';
import { openExplorer } from './screens';

// The Editor tab (docs/features/editor.md): the find widget and search across files.

test('find widget: regex replace all, undo and go to line', async ({ page }) => {
  const code = ['const a1 = 1;', 'const b2 = 2;', 'const c3 = 3;', 'let d = a1 + b2 + c3;', ''].join('\n');
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('const a1');
  await content.click();
  await page.keyboard.press('Meta+Home');

  await page.keyboard.press('Meta+Alt+KeyF');
  const widget = page.getByRole('search', { name: 'Find in file' });
  await expect(widget).toBeVisible();
  await expect(widget.getByRole('textbox', { name: 'Find' })).toBeFocused();
  await page.keyboard.type('([a-z])(\\d)');
  await expect(widget.getByRole('status')).toHaveText('No results');
  await widget.getByRole('button', { name: 'Use Regular Expression' }).click();
  await expect(widget.getByRole('status')).toHaveText('1 of 6');
  await widget.getByRole('textbox', { name: 'Replace' }).fill('$2$1');
  await page.locator('.cd-pane').screenshot({ path: test.info().outputPath('find-widget.png') });
  await widget.getByRole('button', { name: 'Replace All' }).click();
  await expect(content).toContainText('let d = 1a + 2b + 3c;');
  await expect(content).toContainText('const 1a = 1;');
  await expect(widget.getByRole('status')).toHaveText('No results');

  await widget.getByRole('textbox', { name: 'Find' }).focus();
  await page.keyboard.press('Escape');
  await expect(widget).toBeHidden();
  await expect(content).toBeFocused();
  await page.keyboard.press('Meta+z');
  await expect(content).toContainText('let d = a1 + b2 + c3;');

  await page.keyboard.press('Control+g');
  const go = page.getByRole('dialog', { name: 'Go to Line' });
  await expect(go).toBeVisible();
  await page.keyboard.type('3:7');
  await page.keyboard.press('Enter');
  await expect(go).toBeHidden();
  await page.keyboard.type('X');
  await expect(content).toContainText('const Xc3 = 3;');
});

test('find widget: Replace All in selection, then Cmd+E and Cmd+G with the widget closed', async ({ page }) => {
  const code = ['const a1 = 1;', 'const b2 = 2;', 'const c3 = 3;', 'let d = a1 + b2 + c3;', ''].join('\n');
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('const a1');
  await content.click();
  await page.keyboard.press('Meta+Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');

  await page.keyboard.press('Meta+Alt+KeyF');
  const widget = page.getByRole('search', { name: 'Find in file' });
  await widget.getByRole('textbox', { name: 'Find' }).fill('const');
  await expect(widget.getByRole('status')).toHaveText('2 of 3');
  const litLines = () =>
    content.evaluate((el) => {
      const lines = [...el.querySelectorAll('.cm-line')];
      return [...el.querySelectorAll('.cm-searchMatch, .cd-find-hit')]
        .filter((m) => getComputedStyle(m).backgroundColor !== 'rgba(0, 0, 0, 0)')
        .map((m) => lines.indexOf(m.closest('.cm-line') ?? m));
    });
  await expect.poll(litLines).toEqual([0, 1, 2]);
  await widget.getByRole('button', { name: 'Find in Selection' }).click();
  await expect(widget.getByRole('status')).toHaveText('1 of 2');
  await expect.poll(litLines).toEqual([1, 2]);
  await expect(content.locator('.cd-find-scope').first()).toBeVisible();
  await widget.getByRole('textbox', { name: 'Replace' }).fill('var');
  await widget.getByRole('button', { name: 'Replace All' }).click();
  await expect(content).toContainText('const a1 = 1;var b2 = 2;var c3 = 3;');
  await widget.getByRole('textbox', { name: 'Find' }).focus();
  await page.keyboard.press('Escape');
  await expect(widget).toBeHidden();

  await page.keyboard.press('Meta+Home');
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Meta+e');
  await expect(widget).toBeHidden();
  await expect(content).toBeFocused();
  await page.keyboard.press('Meta+g');
  await page.keyboard.type('X');
  await expect(content).toContainText('let d = X + b2 + c3;');
  await page.keyboard.press('Meta+Shift+g');
  await page.keyboard.type('Y');
  await expect(content).toContainText('const Y = 1;');
});

test('search across files: regex, grouped results and Replace All writes once per file', async ({ page }, info) => {
  const disk: Record<string, string> = {
    'server/src/a.ts': 'const foo1 = 1;\nconst foo2 = foo1;\n',
    'web/src/b.ts': 'export const foo3 = 3;\n',
  };
  const searches: URLSearchParams[] = [];
  const puts: { path: string; body: string }[] = [];
  await page.route(
    (u) => u.pathname === '/api/search',
    (r) => {
      const p = new URL(r.request().url()).searchParams;
      searches.push(p);
      if (p.get('regex') !== '1') return r.fulfill({ json: { hits: [], more: false } });
      return r.fulfill({
        json: {
          more: false,
          hits: [
            {
              path: 'server/src/a.ts',
              line: 1,
              text: 'const foo1 = 1;',
              ranges: [[6, 10]],
            },
            {
              path: 'server/src/a.ts',
              line: 2,
              text: 'const foo2 = foo1;',
              ranges: [
                [6, 10],
                [13, 17],
              ],
            },
            {
              path: 'web/src/b.ts',
              line: 1,
              text: 'export const foo3 = 3;',
              ranges: [[13, 17]],
            },
          ],
        },
      });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      if (r.request().method() === 'PUT') {
        puts.push({ path, body: r.request().postData() ?? '' });
        return r.fulfill({ json: { mtime: 2 } });
      }
      return r.fulfill({ json: { content: disk[path] ?? '', mtime: 1 } });
    },
  );
  await openExplorer(page);
  const form = page.getByRole('search', { name: 'Search in files' });
  await form.getByRole('textbox', { name: 'Search' }).fill('foo(\\d)');
  await expect(page.locator('.ex-hint')).toHaveText('No results');
  await form.getByRole('button', { name: 'Use Regular Expression' }).click();
  const results = page.getByRole('tree', { name: 'Search results' });
  await expect(results.getByRole('status')).toHaveText('4 results in 2 files');
  await expect(results.locator('.ex-hit-count')).toHaveText(['3', '1']);
  await expect(results.locator('.ex-hit-mark')).toHaveCount(4);

  await form.getByRole('button', { name: 'Toggle Search Details' }).click();
  await form.getByRole('textbox', { name: 'Files to include' }).fill('*.ts');
  await expect.poll(() => searches.at(-1)?.get('include')).toBe('*.ts');
  expect(searches.at(-1)?.get('regex')).toBe('1');

  await form.getByRole('button', { name: 'Toggle Replace' }).click();
  await form.getByRole('textbox', { name: 'Replace' }).fill('bar$1');
  await page.locator('.explorer').screenshot({ path: info.outputPath('editor-search.png') });
  await results.getByRole('button', { name: 'Replace All', exact: true }).click();
  const ask = page.getByRole('alertdialog', { name: 'Replace All' });
  await expect(ask).toContainText('server/src/a.ts (3)');
  await ask.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect
    .poll(() => puts)
    .toEqual([
      {
        path: 'server/src/a.ts',
        body: 'const bar1 = 1;\nconst bar2 = bar1;\n',
      },
      { path: 'web/src/b.ts', body: 'export const bar3 = 3;\n' },
    ]);
});

test('search replace: one line, dismiss a file, preview, Replace All, an unsaved buffer and Undo', async ({ page }) => {
  const dirty = 'server/src/session/compaction.ts';
  const disk: Record<string, string> = {
    'server/src/a.ts': 'const foo1 = 1;\nconst foo2 = foo1;\n',
    'web/src/b.ts': 'export const foo3 = 3;\n',
    [dirty]: 'const foo4 = 4;\n',
  };
  const hit = (path: string, line: number, text: string, ranges: [number, number][]) => ({ path, line, text, ranges });
  await page.route(
    (u) => u.pathname === '/api/search',
    (r) =>
      r.fulfill({
        json: {
          more: false,
          hits: [
            hit('server/src/a.ts', 1, 'const foo1 = 1;', [[6, 10]]),
            hit('server/src/a.ts', 2, 'const foo2 = foo1;', [
              [6, 10],
              [13, 17],
            ]),
            hit('web/src/b.ts', 1, 'export const foo3 = 3;', [[13, 17]]),
            hit(dirty, 1, 'const foo4 = 4;', [[6, 10]]),
          ],
        },
      }),
  );
  const puts: { path: string; body: string }[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      if (r.request().method() === 'PUT') {
        disk[path] = r.request().postData() ?? '';
        puts.push({ path, body: disk[path] });
        return r.fulfill({ json: { mtime: 2 } });
      }
      return r.fulfill({ json: { content: disk[path] ?? '', mtime: 1 } });
    },
  );
  await openExplorer(page);
  const content = page.locator('.cd-pane .cm-content');
  await page.getByRole('tree', { name: 'Files' }).locator(`[data-path="${dirty}"]`).click();
  await expect(content).toContainText('foo4');
  await content.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('// typed');

  const form = page.getByRole('search', { name: 'Search in files' });
  await form.getByRole('textbox', { name: 'Search' }).fill('foo(\\d)');
  await form.getByRole('button', { name: 'Use Regular Expression' }).click();
  await form.getByRole('button', { name: 'Toggle Replace' }).click();
  await form.getByRole('textbox', { name: 'Replace' }).fill('bar$1');
  const results = page.getByRole('tree', { name: 'Search results' });
  await expect(results.getByRole('status')).toHaveText('5 results in 3 files');

  const lines = results.locator('.lr').filter({ hasText: 'const foo1 = 1;' });
  await lines.focus();
  await page.keyboard.press('Shift+Meta+Digit1');
  await expect.poll(() => puts).toEqual([{ path: 'server/src/a.ts', body: 'const bar1 = 1;\nconst foo2 = foo1;\n' }]);
  await expect(results.getByRole('status')).toHaveText('4 results in 3 files');

  const b = results.locator('.lr').filter({ hasText: 'b.ts' });
  await b.hover();
  await b.getByRole('button', { name: 'Dismiss' }).click();
  await expect(results.getByRole('status')).toHaveText('3 results in 2 files');

  await results.locator('.lr').filter({ hasText: 'const foo2 = foo1;' }).click();
  await expect(page.locator('.cd-compare-name')).toHaveText('server/src/a.ts ↔ server/src/a.ts (Replace Preview)');
  await expect(page.locator('.cd-compare .cm-changedLine').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(content).toContainText('// typed');

  await form.getByRole('textbox', { name: 'Replace' }).press('Alt+Meta+Enter');
  const ask = page.getByRole('alertdialog', { name: 'Replace All' });
  await expect(ask).toContainText(dirty);
  await expect(ask).not.toContainText('b.ts');
  await ask.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.locator('.ex-hint')).toHaveText('No results');
  expect(puts.map((p) => p.path)).toEqual(['server/src/a.ts', 'server/src/a.ts']);
  expect(puts[1].body).toBe('const bar1 = 1;\nconst bar2 = bar1;\n');

  await expect(content).toContainText('const bar4 = 4;');
  const row = page.locator(`.ex-editors [data-path="${dirty}"]`);
  await expect(row.getByRole('img', { name: 'Unsaved changes' })).toBeVisible();
  await expect(content).toContainText('// typed');

  const toast = page.locator('.ui-toast');
  await expect(toast).toContainText('Replaced in 2 files');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(toast).toContainText('Undid replace in 2 files');
  await expect(content).toContainText('const foo4 = 4;');
  await expect(content).toContainText('// typed');
  expect(puts[2]).toEqual({ path: 'server/src/a.ts', body: 'const bar1 = 1;\nconst foo2 = foo1;\n' });

  await expect(results.getByRole('status')).toHaveText('5 results in 3 files');
  await results.locator('.lr').filter({ hasText: 'b.ts' }).focus();
  await page.keyboard.press('Meta+z');
  await expect.poll(() => puts.length).toBe(4);
  expect(puts[3]).toEqual({ path: 'server/src/a.ts', body: 'const foo1 = 1;\nconst foo2 = foo1;\n' });
});

test('keyboard shortcuts: ⌘K ⌘S opens the list, a recorded chord rebinds Delete Line, reset restores it', async ({
  page,
}, info) => {
  const code = ['const a = 1;', 'const b = 2;', 'const c = 3;', ''].join('\n');
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await openExplorer(page);
  const file = page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]');
  await file.click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('const a');
  await content.click();
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+s');

  const group = page.getByRole('region', { name: 'Keyboard Shortcuts' });
  await expect(group).toBeVisible();
  const filter = group.getByRole('textbox', { name: 'Filter keybindings' });
  await expect(filter).toBeFocused();
  const table = group.getByRole('table', { name: 'Keybindings' });
  await filter.fill('peek');
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table).toContainText('Peek References');
  await filter.fill('delete line');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await table.locator('tbody tr').click();

  const dialog = page.getByRole('dialog', { name: 'Change Keybinding: Delete Line' });
  const keys = dialog.getByRole('textbox', { name: 'Press the new keys' });
  await expect(keys).toBeFocused();
  await page.keyboard.press('Meta+d');
  await expect(dialog).toContainText('Also bound to Add Selection To Next Find Match');
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+d');
  await expect(keys).toHaveValue('⌘D');
  await page.keyboard.press('Meta+k');
  await expect(keys).toHaveValue('⌘D ⌘K');
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+y');
  await expect(keys).toHaveValue('⌘K ⌘Y');
  await expect(dialog).toContainText('Up to two strokes');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  const row = table.locator('tbody tr');
  await expect(row).toContainText('⌘K ⌘Y');
  await expect(row).toContainText('User');

  await group.getByRole('button', { name: 'Record keys' }).click();
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+y');
  await expect(group.getByRole('textbox', { name: 'Press keys to filter' })).toHaveValue('⌘K ⌘Y');
  await expect(row).toHaveCount(1);
  await page.locator('.page-settings').screenshot({ path: info.outputPath('editor-keybindings.png') });
  await group.getByRole('button', { name: 'Record keys' }).click();

  await page.getByRole('tab', { name: 'compaction.ts' }).click();
  await content.click();
  await page.keyboard.press('Meta+Home');
  await page.keyboard.press('Meta+Shift+k');
  await expect(content).toContainText('const a');
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+y');
  await expect(content).not.toContainText('const a');

  await page.keyboard.press('Meta+Shift+p');
  await page.keyboard.type('Delete Line');
  await expect(page.locator('.palette')).toContainText('⌘K ⌘Y');
  await page.keyboard.press('Escape');

  await page.keyboard.press('Meta+Shift+p');
  await page.keyboard.type('Open Keyboard Shortcuts');
  await page.keyboard.press('Enter');
  await group.getByRole('textbox', { name: 'Filter keybindings' }).fill('delete line');
  await row.getByRole('button', { name: 'Reset keybinding of Delete Line' }).click();
  await expect(row).toContainText('⇧⌘K');
  await expect(row).toContainText('Default');
});

test('keyboard shortcuts: Quick Open is listed as a workbench key and opens with its new key', async ({ page }) => {
  await openExplorer(page);
  // The first key right after the page loads can be missed, so it is pressed until the palette opens.
  await expect(async () => {
    await page.keyboard.press('Meta+Shift+p');
    await expect(page.locator('.palette')).toBeVisible({ timeout: 500 });
  }).toPass();
  await page.keyboard.type('Open Keyboard Shortcuts');
  await page.keyboard.press('Enter');
  const group = page.getByRole('region', { name: 'Keyboard Shortcuts' });
  const filter = group.getByRole('textbox', { name: 'Filter keybindings' });
  await expect(filter).toBeFocused();
  const row = group.getByRole('table', { name: 'Keybindings' }).locator('tbody tr');
  // Under load the Settings tab can mount again after the first fill and start with an empty filter.
  await expect(async () => {
    await filter.fill('go to file');
    await expect(row).toHaveCount(1, { timeout: 1000 });
  }).toPass();
  await expect(row).toContainText('Workbench');
  await expect(row).toContainText('⌘P');
  await row.click();

  const dialog = page.getByRole('dialog', { name: 'Change Keybinding: Go to File' });
  await expect(dialog.getByRole('textbox', { name: 'Press the new keys' })).toBeFocused();
  await page.keyboard.press('Meta+f');
  await expect(dialog).toContainText('Also bound to Find, Find in Chat or Codex');
  await page.keyboard.press('Meta+f');
  await page.keyboard.press('Alt+Meta+g');
  await page.keyboard.press('Enter');
  await expect(row).toContainText('⌥⌘G');
  await expect(row).toContainText('User');

  const quickOpen = page.getByRole('dialog', { name: 'Go to file' });
  await page.keyboard.press('Meta+p');
  await expect(quickOpen).toBeHidden();
  await page.keyboard.press('Alt+Meta+g');
  await expect(quickOpen).toBeVisible();
  await page.keyboard.press('Escape');

  await page.keyboard.press('Meta+Shift+p');
  await page.keyboard.type('Go to File');
  await expect(page.locator('.palette')).toContainText('⌥⌘G');
  await page.keyboard.press('Escape');
  await row.getByRole('button', { name: 'Reset keybinding of Go to File' }).click();
  await expect(row).toContainText('⌘P');
  await page.keyboard.press('Meta+p');
  await expect(quickOpen).toBeVisible();
});
