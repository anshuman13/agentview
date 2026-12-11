import { expect, test } from './test';
import { loginNew, loginOld, openExplorer, tree } from './screens';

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
  const ask = page.getByRole('alertdialog', {
    name: 'Save the changes to compaction.ts?',
  });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(ask).toBeHidden();
  expect(puts).toEqual([
    {
      path: 'server/src/session/compaction.ts',
      body: 'export const limit = 10;\n// typed',
    },
  ]);
  await expect(row).toBeHidden();
});

test('Save All writes both dirty tabs', async ({ page }) => {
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
  for (const [path, text] of Object.entries(files)) {
    await tree.locator(`[data-path="${path}"]`).click();
    await expect(content).toContainText(text.trim());
    await content.click();
    await page.keyboard.press('Meta+End');
    await page.keyboard.type('// typed');
    await expect(content).toContainText('// typed');
  }
  const editors = page.getByRole('list', { name: 'Open editors' }).or(page.locator('.ex-editors'));
  await expect(editors.getByRole('img', { name: 'Unsaved changes' })).toHaveCount(2);
  await page.keyboard.press('Meta+Alt+KeyS');
  const sorted = Object.entries(files)
    .sort()
    .map(([path, text]) => ({ path, body: `${text}// typed` }));
  await expect.poll(() => [...puts].sort((a, b) => a.path.localeCompare(b.path))).toEqual(sorted);
  await expect(editors.getByRole('img', { name: 'Unsaved changes' })).toHaveCount(0);
});

test('hot exit: unsaved text and its dirty dot come back after a reload', async ({ page }) => {
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({ json: { content: files[path] ?? '', mtime: 1 } });
    },
  );
  await openExplorer(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  const content = page.locator('.cd-pane .cm-content');
  const path = 'server/src/session/compaction.ts';
  await tree.locator(`[data-path="${path}"]`).click();
  await expect(content).toContainText('limit = 10');
  await content.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('// typed');
  await expect(content).toContainText('// typed');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('agentview.hotExit') ?? '')).toContain('// typed');

  await page.reload();
  await expect(content).toContainText('// typed');
  await page.locator('.activitybar [data-view="explorer"]').click();
  const editors = page.getByRole('list', { name: 'Open editors' }).or(page.locator('.ex-editors'));
  await expect(editors.locator(`[data-path="${path}"]`).getByRole('img', { name: 'Unsaved changes' })).toBeVisible();
  await expect(page.locator('.cd-pane .bn-text', { hasText: 'Changed on disk' })).toBeHidden();
});

test('editor aids: folding, brackets, indent guides and two cursors in both themes', async ({ page }, info) => {
  const code = [
    'export class Queue {',
    '  items: string[] = [];',
    '  push(item: string) {',
    '    if (item) {',
    '      this.items.push(item);',
    '    }',
    '  }',
    '  size() {',
    '    return this.items.length;',
    '  }',
    '}',
    '',
  ].join('\n');
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  // A theme change rebuilds the editor, so each theme runs the whole check.
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await openExplorer(page);
    await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
    const content = page.locator('.cd-pane .cm-content');
    await expect(content).toContainText('class Queue');
    await expect(page.locator('.cd-pane .cd-guides').first()).toBeVisible();

    // Fold size() with Alt+Cmd+[ from inside it.
    await content.getByText('return this.items.length;').click();
    await page.keyboard.press('Meta+Alt+BracketLeft');
    await expect(page.locator('.cd-pane .cm-foldPlaceholder')).toBeVisible();
    // A caret after push(item: string) { shows the matched pair; Alt+Cmd+Down adds a second cursor after if (item) {.
    await content.getByText('push(item: string) {').click();
    await page.keyboard.press('End');
    await page.keyboard.press('Meta+Alt+ArrowDown');
    await expect(page.locator('.cd-pane .cm-cursor')).toHaveCount(2);
    await expect(page.locator('.cd-pane .cm-matchingBracket').first()).toBeVisible();

    await page.locator('.cd-pane .cm-gutters').hover();
    await page.locator('.cd-pane').screenshot({ path: info.outputPath(`editor-aids-${scheme}.png`) });
  }
});

const messy = 'export function add(a: number, b: number) {\nreturn a + b;\n      }\n';
const tidy = 'export function add(a: number, b: number) {\n  return a + b;\n}\n';

// Serves `messy` for every file, the formatted text for /api/format, and records PUT bodies.
async function formatRoutes(page: import('@playwright/test').Page) {
  const puts: string[] = [];
  const formats: string[] = [];
  let disk = messy;
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      if (r.request().method() === 'PUT') {
        disk = r.request().postData() ?? '';
        puts.push(disk);
        return r.fulfill({ json: { mtime: puts.length + 1 } });
      }
      return r.fulfill({ json: { content: disk, mtime: puts.length + 1 } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/format',
    (r) => {
      formats.push((r.request().postDataJSON() as { text: string }).text);
      return r.fulfill({ json: { text: tidy } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('return a + b;');
  return { puts, formats, content };
}

test('Format Document replaces the text, marks the file dirty and undoes in one step', async ({ page }) => {
  const { formats, content } = await formatRoutes(page);
  const lines = page.locator('.cd-pane .cm-line');
  // An empty line's innerText is a newline.
  const shown = () => lines.allInnerTexts().then((t) => t.map((l) => l.replace('\n', '')));
  await content.click();
  await page.keyboard.press('Shift+Alt+KeyF');
  await expect.poll(() => formats).toEqual([messy]);
  await expect.poll(() => shown()).toEqual(tidy.split('\n'));
  await expect(page.locator('.cd-pane').getByRole('button', { name: 'Save' })).toBeVisible();
  await page.keyboard.press('Meta+z');
  await expect.poll(() => shown()).toEqual(messy.split('\n'));
});

test('format on save sends the formatted text', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('agentview.formatOnSave', 'true'));
  const { puts, content } = await formatRoutes(page);
  await content.getByText('return a + b;').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' ');
  await page.keyboard.press('Meta+s');
  await expect.poll(() => puts).toEqual([tidy]);
});

test('Auto Save after delay writes once, the editor keeps focus', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('agentview.autoSave', '"afterDelay"'));
  const { puts, formats, content } = await formatRoutes(page);
  await content.getByText('return a + b;').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' // ok');
  await expect.poll(() => puts, { timeout: 4000 }).toHaveLength(1);
  expect(puts[0]).toContain('return a + b; // ok');
  expect(formats).toEqual([]);
  await page.waitForTimeout(1500);
  expect(puts).toHaveLength(1);
  await expect(content).toBeFocused();
  await page.keyboard.type('!');
  await expect(content).toContainText('// ok!');
});

test('Revert File asks first, then shows the disk text again', async ({ page }) => {
  const { puts, content } = await formatRoutes(page);
  await content.getByText('return a + b;').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' // gone');
  await expect(content).toContainText('// gone');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
    await expect(palette).toBeVisible({ timeout: 500 });
  }).toPass();
  await page.keyboard.type('Revert File');
  await palette.getByRole('option', { name: /File: Revert File/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Revert' }).click();
  await expect(content).not.toContainText('// gone');
  await expect(content).toContainText('return a + b;');
  expect(puts).toEqual([]);
});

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

test('file tabs: pin, dirty dot, middle-click close, reopen and close with Cmd+W', async ({ page }, info) => {
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: 'export const x = 1;\n', mtime: 1 } }),
  );
  await openExplorer(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  const strip = page.getByRole('tablist', { name: 'Editor' });
  const tab = (name: string) =>
    strip.getByRole('tab', {
      name: new RegExp(`^${name.replace('.', '\\.')}\\b`),
    });
  for (const f of ['build.ts', 'chatMentions.ts', 'compaction.ts'])
    await tree.locator(`[data-path="server/src/session/${f}"]`).click();
  await expect(tab('compaction.ts')).toHaveAttribute('aria-selected', 'true');

  await tab('build.ts').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pin' }).click();
  await expect(tab('build.ts').getByRole('button', { name: 'Unpin build.ts' })).toBeVisible();
  const names = () => strip.getByRole('tab').evaluateAll((els) => els.map((e) => e.textContent));
  expect((await names()).indexOf('build.ts')).toBe(0);

  const content = page.locator('.cd-pane .cm-content');
  await content.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('// edit');
  await expect(tab('compaction.ts').locator('.ui-tab-close.dirty')).toBeVisible();
  await page.locator('.editor-group').screenshot({ path: info.outputPath('editor-tabs.png') });

  await tab('chatMentions.ts').click({ button: 'middle' });
  await expect(tab('chatMentions.ts')).toBeHidden();
  await page.keyboard.press('Meta+Shift+T');
  await expect(tab('chatMentions.ts')).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('Meta+w');
  await expect(tab('chatMentions.ts')).toBeHidden();
  await expect(tab('compaction.ts')).toHaveAttribute('aria-selected', 'true');

  await tree.locator('[data-path="server/src/session/styles.css"]').click();
  await tree.locator('[data-path="server/src/session/chatMentions.ts"]').click();
  await expect(tab('styles.css')).toBeVisible();
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
    await expect(palette).toBeVisible({ timeout: 500 });
  }).toPass();
  await page.keyboard.type('Close Other Editors');
  await palette.getByRole('option', { name: /View: Close Other Editors/ }).click();
  await expect(tab('build.ts')).toBeVisible();
  await expect(tab('compaction.ts')).toBeVisible();
  await expect(tab('styles.css')).toBeHidden();
});

test('split editor: Cmd+\\ splits, each group keeps its file and tabs, the last tab closes the split', async ({
  page,
}, info) => {
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({
        json: { content: files[path] ?? 'export const x = 1;\n', mtime: 1 },
      });
    },
  );
  await openExplorer(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  const open = (f: string) => tree.locator(`[data-path="server/src/session/${f}"]`).click();
  const left = page.getByRole('tablist', { name: 'Editor', exact: true });
  const right = page.getByRole('tablist', { name: 'Editor group 2' });
  const groups = page.locator('.cd-group');
  await open('compaction.ts');
  await page.locator('.cd-pane .cm-content').click();
  await page.keyboard.press('Meta+\\');
  await expect(groups).toHaveCount(2);
  await expect(right.getByRole('tab', { name: /^compaction\.ts/ })).toHaveAttribute('aria-selected', 'true');
  await expect(groups.nth(1)).toHaveClass(/focused/);

  await open('chatMentions.ts');
  const rightText = groups.nth(1).locator('.cm-content');
  await expect(rightText).toContainText('mentions = []');
  await expect(groups.nth(0).locator('.cm-content')).toContainText('limit = 10');
  await rightText.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('// right');
  await expect(rightText).toContainText('// right');
  await expect(right.getByRole('tab', { name: /^chatMentions\.ts/ }).locator('.ui-tab-close.dirty')).toBeVisible();
  await expect(left.getByRole('tab', { name: /^chatMentions\.ts/ })).toHaveCount(0);
  await page.locator('.editor-group').screenshot({ path: info.outputPath('editor-split.png') });

  await page.keyboard.press('Meta+1');
  await expect(groups.nth(0)).toHaveClass(/focused/);
  await expect(groups.nth(0).locator('.cm-content')).toContainText('limit = 10');
  await expect(rightText).toContainText('// right');
  await page.keyboard.press('Meta+2');
  await expect(groups.nth(1)).toHaveClass(/focused/);

  const compaction = right.getByRole('tab', { name: /^compaction\.ts/ });
  await compaction.hover();
  await compaction.getByRole('button', { name: 'Close compaction.ts' }).click();
  const mentions = right.getByRole('tab', { name: /^chatMentions\.ts/ });
  await mentions.hover();
  await mentions.getByRole('button', { name: 'Close chatMentions.ts' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: "Don't Save" }).click();
  await expect(groups).toHaveCount(1);
  await expect(page.locator('.cd-pane .cm-content')).toContainText('limit = 10');
});

test('split editor: the same file in both groups shares edits and one dirty state', async ({ page }) => {
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: 'export const limit = 10;\n', mtime: 1 } }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const groups = page.locator('.cd-group');
  await page.locator('.cd-pane .cm-content').click();
  await page.keyboard.press('Meta+\\');
  await expect(groups).toHaveCount(2);
  const left = page.getByRole('tablist', { name: 'Editor', exact: true });
  const right = page.getByRole('tablist', { name: 'Editor group 2' });
  const [l, r] = [await left.boundingBox(), await right.boundingBox()];
  expect(r?.y).toBe(l?.y);
  expect(Math.abs((r?.x ?? 0) - ((await groups.nth(1).boundingBox())?.x ?? 0))).toBeLessThan(2);

  await groups.nth(0).locator('.cm-content').click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('// left');
  await expect(groups.nth(1).locator('.cm-content')).toContainText('// left');
  await groups.nth(1).locator('.cm-content').click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type(' right');
  await expect(groups.nth(0).locator('.cm-content')).toContainText('// left right');
  for (const strip of [left, right])
    await expect(strip.getByRole('tab', { name: /^compaction\.ts/ }).locator('.ui-tab-close.dirty')).toBeVisible();
});

test('status bar: Ln/Col, selection, indent, encoding, EOL and language', async ({ page }, info) => {
  const code = 'def f():\r\n    if x:\r\n        return 1\r\n';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('return 1');
  const bar = page.locator('footer.statusbar');
  await content.click();
  await page.keyboard.press('Meta+Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(bar.getByRole('button', { name: /^Ln 2, Col 8 \(2 selected\)/ })).toBeVisible();
  for (const text of ['Spaces: 4', 'UTF-8', 'CRLF', 'TypeScript']) await expect(bar.getByText(text)).toBeVisible();
  await bar.screenshot({ path: info.outputPath('editor-statusbar.png') });

  await bar.getByRole('button', { name: /Go to Line/ }).click();
  const go = page.getByRole('dialog', { name: 'Go to Line' });
  await expect(go).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(go).toBeHidden();

  await bar.getByText('Spaces: 4').click();
  await page.getByRole('option', { name: 'Convert Indentation to Tabs' }).click();
  await expect(bar.getByText('Tab Size: 4')).toBeVisible();
  await expect.poll(() => content.evaluate((el) => el.textContent?.includes('\t\treturn 1'))).toBe(true);
});

test('editor settings: wrap, whitespace and tab size reach the editor', async ({ page }, info) => {
  await page.goto('/?page=settings');
  await page.getByRole('button', { name: 'Editor', exact: true }).click();
  const group = page.getByRole('region', { name: 'Editor' });
  await expect(group.getByRole('radiogroup', { name: 'Code font size' })).toBeVisible();
  await group.getByRole('radiogroup', { name: 'Tab size' }).getByText('8', { exact: true }).click();
  await group.getByRole('switch', { name: 'Word wrap' }).click();
  await group.getByRole('radiogroup', { name: 'Render whitespace' }).getByText('Boundary').click();
  await group.screenshot({ path: info.outputPath('editor-settings.png') });

  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: 'const  a = 1;  \n', mtime: 1 } }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const editor = page.locator('.cd-pane .cm-editor');
  await expect(editor.locator('.cm-content')).toContainText('a = 1');
  await expect(editor.locator('.cm-lineWrapping')).toHaveCount(1);
  await expect(editor.locator('.cm-highlightSpace')).toHaveCount(4);
  await expect(page.locator('footer.statusbar').getByText('Spaces: 8')).toBeVisible();
});

test('breadcrumb symbols and sticky scroll', async ({ page }, info) => {
  const body = Array.from({ length: 40 }, (_, i) => `    const step${i} = ${i};`).join('\n');
  const code = `export class Shop {\n  open(day: number) {\n${body}\n    return day;\n  }\n}\n\nfunction main() {\n  return 1;\n}\n`;
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const pane = page.locator('.cd-pane');
  await expect(pane.locator('.cm-content')).toContainText('step0');
  await pane.locator('.cm-scroller').evaluate((el) => {
    el.scrollTop = 20 * (el.querySelector('.cm-line')?.getBoundingClientRect().height ?? 18);
  });
  const sticky = pane.locator('.cd-sticky-row');
  await expect(sticky).toHaveCount(2);
  await expect(sticky.nth(0)).toContainText('export class Shop {');
  await expect(sticky.nth(1)).toContainText('open(day: number) {');
  await pane.locator('.cm-line', { hasText: 'step30 ' }).click();
  const crumbs = pane.locator('.cd-crumbs');
  await expect(crumbs.getByRole('button', { name: 'Shop' })).toBeVisible();
  await expect(crumbs.getByRole('button', { name: 'open' })).toBeVisible();
  await pane.screenshot({ path: info.outputPath('editor-sticky.png') });

  await sticky.nth(0).click();
  await expect(sticky).toHaveCount(0);

  await crumbs.getByRole('button', { name: 'Shop' }).click();
  const symbols = page.getByRole('dialog', { name: 'Go to Symbol' });
  await expect(symbols.getByRole('option')).toHaveText([/Shop/, /main/]);
  await symbols.getByRole('option', { name: /main/ }).click();
  await expect(crumbs.getByRole('button', { name: 'main' })).toBeVisible();

  await crumbs.getByRole('button', { name: 'session' }).click();
  await expect(page.getByRole('dialog', { name: 'Files in server/src/session' })).toBeVisible();
});

test('minimap draws the file, shades the view and scrolls on click', async ({ page }, info) => {
  const body = Array.from({ length: 300 }, (_, i) => `  const value${i} = 'text ${i}'; // note ${i}`).join('\n');
  const code = `export function main() {\n${body}\n  return 0;\n}\n`;
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.addInitScript(() => localStorage.setItem('agentview.minimap', 'true'));
  await page.setViewportSize({ width: 2200, height: 900 });
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await openExplorer(page);
    await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
    const pane = page.locator('.cd-pane');
    await expect(pane.locator('.cm-content')).toContainText('value0');
    const map = pane.locator('.cd-minimap');
    await expect(map).toBeVisible();
    await pane.screenshot({
      path: info.outputPath(`editor-minimap-${scheme}.png`),
    });
  }
  const pane = page.locator('.cd-pane');
  const scroller = pane.locator('.cm-scroller');
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(0);
  const box = await pane.locator('.cd-minimap').boundingBox();
  if (!box) throw new Error('no minimap');
  await page.mouse.click(box.x + 20, box.y + 400);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(1000);
  await expect(pane.locator('.cd-minimap-shade')).toHaveCSS('top', /^\d/);

  await page.setViewportSize({ width: 800, height: 900 });
  await expect(pane.locator('.cd-minimap')).toBeHidden();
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
  await results.getByRole('button', { name: 'Replace All' }).click();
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

test('TypeScript: hover card, error squiggle, F12 to another file and Shift+F12 references', async ({ page }, info) => {
  const code = 'export const limit = 10;\nexport const total: string = limit;\n';
  const ops: string[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({
        json: {
          content: path.endsWith('compaction.ts') ? code : files[path],
          mtime: 1,
        },
      });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const { op } = r.request().postDataJSON() as { op: string };
      ops.push(op);
      const at = (path: string, line: number, text?: string) => ({
        path,
        line,
        col: 14,
        endLine: line,
        endCol: 19,
        text,
      });
      const replies: Record<string, unknown> = {
        diagnostics: {
          diagnostics: [
            {
              line: 2,
              col: 14,
              endLine: 2,
              endCol: 19,
              message: "Type 'number' is not assignable to type 'string'.",
              code: 2322,
              severity: 'error',
            },
          ],
        },
        quickinfo: {
          info: {
            kind: 'const',
            text: 'const limit: 10',
            docs: 'How many turns a chat keeps.',
          },
        },
        completions: {
          completions: [
            { name: 'addEventListener', kind: 'function', sort: '15' },
            {
              name: 'addMention',
              kind: 'function',
              sort: '16',
              module: './mentions',
              source: '/r/mentions',
              action: true,
            },
          ],
        },
        completionDetails: {
          details: {
            text: 'function addMention(name: string): void',
            docs: 'Adds a mention to the chat.',
            edits: [
              {
                from: 0,
                to: 0,
                insert: "import { addMention } from './mentions';\n",
              },
            ],
          },
        },
        definition: { spans: [at('server/src/session/chatMentions.ts', 1)] },
        references: {
          spans: [
            at('server/src/session/compaction.ts', 1, 'export const limit = 10;'),
            at('server/src/session/compaction.ts', 2, 'export const total: string = limit;'),
          ],
        },
      };
      return r.fulfill({ json: replies[op] });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const pane = page.locator('.cd-pane');
  const content = pane.locator('.cm-content');
  await expect(content).toContainText('limit = 10');
  await expect(pane.locator('.cm-lintRange-error')).toHaveText('total');
  const bar = page.locator('footer.statusbar');
  await expect(bar.getByRole('button', { name: /^1 errors, 0 warnings/ })).toBeVisible();

  await content.getByText('limit', { exact: true }).last().hover();
  const card = pane.locator('.cd-ts-hover');
  await expect(card).toContainText('const limit: 10');
  await expect(card).toContainText('How many turns a chat keeps.');
  await pane.screenshot({ path: info.outputPath('editor-ts-hover.png') });

  await content.getByText('limit', { exact: true }).first().click();
  await page.keyboard.press('Shift+F12');
  const refs = page.getByRole('region', { name: 'References' });
  await expect(refs.getByRole('listitem')).toHaveCount(2);
  await expect(refs).toContainText("2 references to 'limit' in 1 file");
  await refs.getByRole('listitem').nth(1).click();
  await expect(bar.getByRole('button', { name: /^Ln 2, Col 14/ })).toBeVisible();

  await page.keyboard.press('F12');
  await expect(content).toContainText('mentions = []');
  expect(ops).toContain('definition');

  await content.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('addM');
  await expect(pane.locator('.cm-tooltip-autocomplete').getByRole('option')).toHaveText(['addMention./mentions']);
  await expect(pane.locator('.cm-completionInfo')).toContainText('Adds a mention to the chat.');
  await pane.screenshot({ path: info.outputPath('editor-ts-complete.png') });
  await page.keyboard.press('Enter');
  await expect(content).toContainText("import { addMention } from './mentions';");
  await expect(content.locator('.cm-line').last()).toHaveText('addMention');
});

test('nothing lost: diff views, revert, Add to chat and the conflict banner', async ({ page }, info) => {
  const puts: { body: string; force: boolean }[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      if (r.request().method() !== 'PUT')
        return r.fulfill({
          json: { content: loginNew, original: loginOld, mtime: 1 },
        });
      const force = new URL(r.request().url()).searchParams.has('force');
      puts.push({ body: r.request().postData() ?? '', force });
      return puts.length === 2
        ? r.fulfill({ status: 409, json: { error: 'changed' } })
        : r.fulfill({ json: { mtime: 2 } });
    },
  );
  await page.goto('/');
  await page.locator('.activitybar [data-view="changes"]').click();
  await page.locator('.scm-file').filter({ hasText: 'login.ts' }).click();
  const pane = page.locator('.cd-pane');
  await expect(pane.locator('.cm-deletedLine').filter({ hasText: 'ttl = 60' })).toBeVisible();
  await pane.screenshot({ path: info.outputPath('editor-diff.png') });

  await pane.getByRole('button', { name: 'Show the change side by side' }).click();
  await expect(pane.locator('.cm-merge-a')).toContainText('ttl = 60');
  await expect(pane.locator('.cm-merge-b')).toContainText('ttl = 3600');
  await pane.getByRole('button', { name: 'Show the change inline' }).click();
  await expect(pane.locator('.cm-merge-a')).toBeHidden();
  await pane.getByRole('button', { name: 'Changes only' }).click();
  await expect(pane.getByRole('button', { name: 'Changes only' })).toHaveAttribute('aria-pressed', 'false');

  await pane.locator('.cm-line').filter({ hasText: 'ttl = 3600' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Revert this change' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Revert' }).click();
  await expect.poll(() => puts.length).toBe(1);
  expect(puts[0].body).toContain('const ttl = 60;');

  await pane.getByRole('button', { name: 'Show the change against the last commit' }).click();
  const content = pane.locator('.cm-content');
  const inserted = page.evaluate(
    () =>
      new Promise<string>((r) =>
        window.addEventListener('agentview:insert', (e) => r((e as CustomEvent).detail.text), { once: true }),
      ),
  );
  await content.getByText('// Signs the user in for an hour.').dblclick();
  await pane.getByRole('button', { name: 'Add to chat' }).click();
  expect(await inserted).toContain('src/login.ts');

  await content.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('// typed');
  await page.keyboard.press('Meta+s');
  const banner = pane.locator('.bn-text', { hasText: 'Changed on disk' });
  await expect(banner).toBeVisible();
  await pane.getByRole('button', { name: 'Overwrite' }).click();
  await expect(banner).toBeHidden();
  expect(puts.slice(1).map((p) => p.force)).toEqual([false, true]);
  expect(puts[2].body).toContain('// typed');
});

test('nothing lost: Markdown render and CSV table keep their toggles', async ({ page }) => {
  const text: Record<string, string> = {
    'README.md': '# Notes\n\nSome **bold** text.\n',
    'data.csv': 'name,count\nalpha,3\nbeta,5\n',
  };
  await page.route(
    (u) => u.pathname === '/api/dir',
    (r) =>
      r.fulfill({
        json: new URL(r.request().url()).searchParams.get('path')
          ? []
          : [...(tree[''] as unknown[]), { name: 'data.csv', dir: false, hidden: false }],
      }),
  );
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) =>
      r.fulfill({
        json: {
          content: text[new URL(r.request().url()).searchParams.get('path') ?? ''] ?? '',
          mtime: 1,
        },
      }),
  );
  await page.goto('/');
  await page.locator('.activitybar [data-view="explorer"]').click();
  const files = page.getByRole('tree', { name: 'Files' });
  const pane = page.locator('.cd-pane');

  await files.locator('[data-path="data.csv"]').click();
  await expect(pane.locator('.csv td').filter({ hasText: 'beta' })).toBeVisible();
  await pane.getByRole('button', { name: 'Show the raw text' }).click();
  await expect(pane.locator('.cm-content')).toContainText('alpha,3');

  // Each file keeps its own toggle: README opens rendered although the CSV shows raw text.
  await files.locator('[data-path="README.md"]').click();
  await expect(pane.getByRole('heading', { name: 'Notes' })).toBeVisible();
  await pane.getByRole('button', { name: 'Show the Markdown source' }).click();
  await expect(pane.locator('.cm-content')).toContainText('Some **bold** text.');
  await files.locator('[data-path="data.csv"]').click();
  await expect(pane.locator('.cm-content')).toContainText('alpha,3');
  await files.locator('[data-path="README.md"]').click();
  await expect(pane.locator('.cm-content')).toContainText('Some **bold** text.');
});

test('TypeScript: F2 renames in the open file and, after a Confirm, in a closed one', async ({ page }, info) => {
  const code = 'export const limit = 10;\nexport const total = limit;\n';
  const other = "import { limit } from './compaction';\n";
  const puts: { path: string; body: string }[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      if (r.request().method() === 'PUT') {
        puts.push({ path, body: r.request().postData() ?? '' });
        return r.fulfill({ json: { mtime: 2 } });
      }
      const content = path.endsWith('compaction.ts') ? code : path.endsWith('turns.ts') ? other : files[path];
      return r.fulfill({ json: { content, mtime: 1 } });
    },
  );
  const asked: { op: string; name?: string }[] = [];
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const body = r.request().postDataJSON() as { op: string; name?: string };
      asked.push(body);
      if (body.op !== 'rename') return r.fulfill({ json: { error: 'stub' } });
      const span = (line: number, col: number) => ({
        line,
        col,
        endLine: line,
        endCol: col + 5,
        insert: body.name,
      });
      return r.fulfill({
        json: {
          rename: [
            {
              path: 'server/src/session/compaction.ts',
              edits: [span(1, 14), span(2, 22)],
            },
            { path: 'server/src/session/turns.ts', edits: [span(1, 10)] },
          ],
        },
      });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const pane = page.locator('.cd-pane');
  const content = pane.locator('.cm-content');
  await expect(content).toContainText('limit = 10');

  await content.getByText('limit', { exact: true }).first().click();
  await page.keyboard.press('F2');
  const input = page.getByRole('textbox', { name: 'Rename Symbol' });
  await expect(input).toHaveValue('limit');
  await pane.screenshot({ path: info.outputPath('editor-ts-rename.png') });
  await input.fill('maxTurns');
  await page.keyboard.press('Enter');
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText("Rename 'limit' to 'maxTurns'?");
  await expect(ask).toContainText('3 edits in 2 files');
  await expect(ask.getByRole('listitem')).toHaveText([
    'server/src/session/compaction.ts (2)',
    'server/src/session/turns.ts (1)',
  ]);
  await ask.getByRole('button', { name: 'Rename' }).click();

  await expect(content).toContainText('export const maxTurns = 10;');
  await expect(content).toContainText('export const total = maxTurns;');
  expect(puts).toEqual([
    {
      path: 'server/src/session/turns.ts',
      body: "import { maxTurns } from './compaction';\n",
    },
  ]);
  expect(asked.find((a) => a.op === 'rename')?.name).toBe('maxTurns');
  await content.click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(content).toContainText('export const total = limit;');
});

test('TypeScript: Cmd+. applies a quick fix and Shift+Alt+O organizes imports', async ({ page }, info) => {
  const code = "import { unused } from './x';\nexport const total = limit;\n";
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  const asked: { op: string; pos?: number }[] = [];
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const body = r.request().postDataJSON() as { op: string; pos?: number };
      asked.push(body);
      const edit = (line: number, endLine: number, insert: string) => ({
        line,
        col: 1,
        endLine,
        endCol: 1,
        insert,
      });
      const path = 'server/src/session/compaction.ts';
      if (body.op === 'codeFixes')
        return r.fulfill({
          json: {
            fixes: [
              {
                description: "Add import from './limits'",
                files: [
                  {
                    path,
                    edits: [edit(1, 1, "import { limit } from './limits';\n")],
                  },
                ],
              },
              {
                description: "Declare 'limit'",
                files: [{ path, edits: [edit(2, 2, 'const limit = 0;\n')] }],
              },
            ],
          },
        });
      if (body.op === 'organizeImports')
        return r.fulfill({
          json: { edits: [{ path, edits: [edit(2, 3, '')] }] },
        });
      return r.fulfill({ json: { error: 'stub' } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const pane = page.locator('.cd-pane');
  const content = pane.locator('.cm-content');
  await expect(content).toContainText('total = limit');

  await content.getByText('limit', { exact: true }).click();
  await page.keyboard.press('ControlOrMeta+.');
  const pick = page.getByRole('dialog', { name: 'Quick Fix' });
  await expect(pick.getByRole('option')).toHaveText(["Add import from './limits'", "Declare 'limit'"]);
  await page.screenshot({ path: info.outputPath('editor-ts-quickfix.png') });
  await page.keyboard.press('Enter');
  await expect(pick).toBeHidden();
  await expect(content).toContainText("import { limit } from './limits';import { unused }");
  expect(asked.find((a) => a.op === 'codeFixes')?.pos).toBeGreaterThan(30);

  await page.keyboard.press('Shift+Alt+KeyO');
  await expect(content).not.toContainText('unused');
  await expect(content).toContainText("import { limit } from './limits';export const total");
  await page.keyboard.press('ControlOrMeta+z');
  await expect(content).toContainText('unused');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(content).not.toContainText('./limits');
});

test('Biome lint diagnostics show a squiggle and Cmd+. applies the safe fixes', async ({ page }, info) => {
  const code = 'let total = 1;\nexport { total };\n';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => r.fulfill({ json: { error: 'stub' } }),
  );
  await page.route(
    (u) => u.pathname === '/api/lint',
    (r) =>
      r.fulfill({
        json: {
          diagnostics: [
            {
              line: 1,
              col: 1,
              endLine: 1,
              endCol: 4,
              message: 'This let declares a variable that is only assigned once.',
              severity: 'warning',
              rule: 'lint/style/useConst',
              fixable: true,
            },
          ],
          fixed: 'const total = 1;\nexport { total };\n',
        },
      }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content.locator('.cm-lintRange-warning')).toHaveText('let');
  await content.locator('.cm-lintRange-warning').hover();
  await expect(page.locator('.cm-tooltip-lint')).toContainText('biome lint/style/useConst');
  await page.screenshot({ path: info.outputPath('editor-biome-lint.png') });

  await content.getByText('total', { exact: true }).first().click();
  await page.keyboard.press('ControlOrMeta+.');
  const pick = page.getByRole('dialog', { name: 'Quick Fix' });
  await expect(pick.getByRole('option')).toHaveText(['Fix all Biome safe fixes']);
  await page.keyboard.press('Enter');
  await expect(content).toContainText('const total = 1;');
});

test('TypeScript: typing ( shows signature help, , moves the bold parameter, Esc closes', async ({ page }, info) => {
  const code = "import { add } from './lib';\nexport const sum = 1;\n";
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const body = r.request().postDataJSON() as {
        op: string;
        text: string;
        pos: number;
      };
      if (body.op !== 'signatureHelp') return r.fulfill({ json: { error: 'stub' } });
      const before = body.text.slice(0, body.pos);
      const call = before.lastIndexOf('add(');
      if (call < 0 || before.slice(call).includes(')')) return r.fulfill({ json: { signature: null } });
      const second = before.slice(call).includes(',');
      const signature = {
        text: 'add(a: number, b: number): number',
        from: second ? 15 : 4,
        to: second ? 24 : 13,
        param: second ? 'The second number.' : 'The first number.',
        docs: 'Adds two numbers.',
      };
      return r.fulfill({ json: { signature } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('sum = 1');

  await content.getByText('1', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' + add(');
  const card = page.locator('.cd-ts-signature');
  await expect(card.locator('b')).toHaveText('a: number');
  await expect(card).toContainText('The first number.');
  await page.keyboard.type('1,');
  await expect(card.locator('b')).toHaveText('b: number');
  await page.screenshot({ path: info.outputPath('editor-ts-signature.png') });
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();

  await page.keyboard.press('ControlOrMeta+Shift+Space');
  await expect(card.locator('b')).toHaveText('b: number');
  await page.keyboard.type(' 2)');
  await expect(card).toBeHidden();
});

test('change markers: bars against HEAD, peek with Revert Change and Alt+F5 in both themes', async ({ page }, info) => {
  const original = [
    'export function total(rows: number[]) {',
    '  let sum = 0;',
    '  for (const r of rows) sum += r;',
    '  // done',
    '  return sum;',
    '}',
    '',
  ].join('\n');
  const content = [
    '// Sums the rows.',
    'export function total(rows: number[]) {',
    '  let sum = 1;',
    '  for (const r of rows) sum += r;',
    '  return sum;',
    '}',
    '',
  ].join('\n');
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content, original, mtime: 1 } }),
  );
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await openExplorer(page);
    await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
    const pane = page.locator('.cd-pane');
    const toggle = pane.getByRole('button', { name: 'Show the change against the last commit' });
    if ((await toggle.getAttribute('aria-pressed')) !== 'false') await toggle.click();
    await expect(pane.locator('.cd-chg-add')).toHaveCount(1);
    await expect(pane.locator('.cd-chg-modify')).toHaveCount(1);
    await expect(pane.locator('.cd-chg-delete')).toHaveCount(1);

    await pane.locator('.cd-chg-modify').click();
    const peek = pane.locator('.cd-peek');
    await expect(peek).toContainText('let sum = 0;');
    await expect(peek).toContainText('2 of 3');
    await pane.screenshot({ path: info.outputPath(`editor-changes-${scheme}.png`) });
    await peek.getByRole('button', { name: 'Next Change' }).click();
    await expect(peek).toContainText('// done');
    await page.keyboard.press('Escape');
    await expect(peek).toHaveCount(0);
  }

  // Alt+F5 from line 1 goes to the modified line; Revert Change puts HEAD's text back and marks the file dirty.
  const content_ = page.locator('.cd-pane .cm-content');
  await content_.getByText('// Sums the rows.').click();
  await page.keyboard.press('Alt+F5');
  await expect(page.locator('.cd-pane .cm-activeLine')).toContainText('let sum = 1;');
  await page.locator('.cd-pane .cd-chg-modify').click();
  await page.locator('.cd-peek').getByRole('button', { name: 'Revert Change' }).click();
  await expect(content_).toContainText('let sum = 0;');
  await expect(page.locator('.cd-pane .cd-chg-modify')).toHaveCount(0);
  await expect(page.locator('.cd-pane').getByRole('button', { name: 'Save', exact: true })).toBeVisible();
});

test('Go to Symbol: Shift+Cmd+O lists and jumps, : goes to a line, Cmd+T opens a workspace symbol', async ({
  page,
}, info) => {
  const code = 'export class Cart {\n  size = 1;\n  add() {}\n}\n\nexport function total() {}\n';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const body = r.request().postDataJSON() as { op: string; name?: string };
      if (body.op === 'navtree')
        return r.fulfill({
          json: {
            symbols: [
              { name: 'Cart', kind: 'class', line: 1, col: 14, depth: 0 },
              { name: 'size', kind: 'property', line: 2, col: 3, depth: 1 },
              { name: 'add', kind: 'method', line: 3, col: 3, depth: 1 },
              { name: 'total', kind: 'function', line: 6, col: 17, depth: 0 },
            ],
          },
        });
      if (body.op === 'navto')
        return r.fulfill({
          json: {
            symbols: [
              {
                name: 'mentions',
                kind: 'const',
                line: 1,
                col: 1,
                depth: 0,
                path: 'server/src/session/chatMentions.ts',
              },
            ],
          },
        });
      return r.fulfill({ json: { error: 'stub' } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('class Cart');
  await content.click();

  await page.keyboard.press('ControlOrMeta+Shift+O');
  const list = page.getByRole('listbox', { name: 'Symbols' });
  await expect(list.getByRole('option')).toHaveText(['Cart1', 'size2', 'add3', 'total6']);
  await page
    .locator('.switcher')
    .evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  await page.screenshot({ path: info.outputPath('editor-go-to-symbol.png') });
  await page.keyboard.type('tot');
  await expect(list.getByRole('option')).toHaveText(['total6']);
  await page.keyboard.press('Enter');
  await expect(list).toBeHidden();
  await expect(page.locator('.cd-pane .cm-activeLine')).toContainText('function total');

  await page.keyboard.press('ControlOrMeta+P');
  await page.keyboard.type(':2');
  await page.keyboard.press('Enter');
  await expect(page.locator('.cd-pane .cm-activeLine')).toContainText('size = 1');

  await page.keyboard.press('ControlOrMeta+T');
  await page.keyboard.type('ment');
  const found = page.getByRole('listbox', { name: 'Symbols' }).getByRole('option');
  await expect(found).toHaveText(['mentionsserver/src/session/chatMentions.ts:1']);
  await page.keyboard.press('Enter');
  await expect(page.locator('.cd-pane .cm-activeLine')).toBeVisible();
  await expect(page.getByRole('tab', { name: /chatMentions\.ts/ })).toBeVisible();
});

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
  expect(puts).toEqual([{ path: 'src/main.ts', body: "import { one } from './util';\n" }]);
  await expect(page.locator('.cd-pane .cm-content')).toContainText('export const one');

  await tree.locator('[data-path="src/util.ts"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const ask = page.getByRole('alertdialog', { name: "Delete 'util.ts'?" });
  await ask.getByRole('button', { name: 'Move to Trash' }).click();
  await expect(tree.locator('[data-path="src/util.ts"]')).toBeHidden();
  await expect(page.getByRole('tab', { name: /util\.ts/ })).toHaveCount(0);
  expect(posts).toEqual([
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
  expect(renames).toEqual([{ from: 'src/lib.ts', to: 'src/util/lib.ts' }]);
  expect(puts).toEqual([{ path: 'src/main.ts', body: "import { one } from './util/lib';\n" }]);

  await tree.locator('[data-path="src/util"]').dragTo(tree.locator('[data-path="src/util/two.ts"]'));
  expect(renames).toHaveLength(1);
});

test('Symbol highlights mark reads and writes, Alt+F12 peeks the definition', async ({ page }, info) => {
  const code = 'const total = 1;\nexport const sum = total + 1;\n';
  const path = 'server/src/session/compaction.ts';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const body = r.request().postDataJSON() as { op: string };
      if (body.op === 'highlights')
        return r.fulfill({
          json: {
            highlights: [
              { from: 6, to: 11, write: true },
              { from: 36, to: 41, write: false },
            ],
          },
        });
      if (body.op === 'definition')
        return r.fulfill({ json: { spans: [{ path, line: 1, col: 7, endLine: 1, endCol: 12 }] } });
      return r.fulfill({ json: { error: 'stub' } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator(`[data-path="${path}"]`).click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('export const sum');
  await content.getByText('export const sum = total + 1;').click();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(content.locator('.cd-symbol-write')).toHaveText('total');
  await expect(content.locator('.cd-symbol-read')).toHaveText('total');

  await page.keyboard.press('Alt+F12');
  const peek = page.locator('.cd-peek-definition');
  await expect(peek).toContainText(`${path}:1`);
  await expect(peek.locator('.cd-peek-lines')).toContainText('const total = 1;');
  await page.screenshot({ path: info.outputPath('editor-peek-definition.png') });
  await page.keyboard.press('Escape');
  await expect(peek).toBeHidden();
});

test('Go Back: F12 into another file, Ctrl+- returns to the call site, Ctrl+Shift+- goes forward', async ({ page }) => {
  const code = 'import { mentions } from "./chatMentions";\nexport const count = mentions.length;\n';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({ json: { content: path.endsWith('compaction.ts') ? code : files[path], mtime: 1 } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const { op } = r.request().postDataJSON() as { op: string };
      if (op === 'definition')
        return r.fulfill({
          json: { spans: [{ path: 'server/src/session/chatMentions.ts', line: 1, col: 14, endLine: 1, endCol: 22 }] },
        });
      return r.fulfill({ json: { error: 'stub' } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  const bar = page.locator('footer.statusbar');
  await content.getByText('export const count = mentions.length;').click();
  await page.keyboard.press('End');
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowLeft');
  await expect(bar.getByRole('button', { name: /^Ln 2, Col 28/ })).toBeVisible();

  await page.keyboard.press('F12');
  await expect(content).toContainText('mentions = []');
  await page.keyboard.press('Control+Minus');
  await expect(content).toContainText('count = mentions.length');
  await expect(bar.getByRole('button', { name: /^Ln 2, Col 28/ })).toBeVisible();
  await page.keyboard.press('Control+Shift+Minus');
  await expect(content).toContainText('mentions = []');
});

test('Problems panel lists the diagnostics of every open file, filters them and F8 moves across files', async ({
  page,
}, info) => {
  const diag = (line: number, message: string, severity: string, rule: string) => ({
    line,
    col: 1,
    endLine: line,
    endCol: 4,
    message,
    severity,
    rule,
    fixable: false,
  });
  const lints: Record<string, object[]> = {
    'server/src/session/compaction.ts': [diag(1, 'Compaction error here', 'error', 'lint/a')],
    'server/src/session/chatMentions.ts': [
      diag(1, 'Mentions warning', 'warning', 'lint/b'),
      diag(2, 'Mentions error', 'error', 'lint/c'),
    ],
  };
  const texts: Record<string, string> = {
    'server/src/session/compaction.ts': 'export const limit = 10;\n',
    'server/src/session/chatMentions.ts': 'export const mentions = [];\nexport const more = 1;\n',
  };
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) =>
      r.fulfill({
        json: { content: texts[new URL(r.request().url()).searchParams.get('path') ?? ''] ?? '', mtime: 1 },
      }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => r.fulfill({ json: { error: 'stub' } }),
  );
  await page.route(
    (u) => u.pathname === '/api/lint',
    (r) => r.fulfill({ json: { diagnostics: lints[r.request().postDataJSON().path] ?? [] } }),
  );
  await openExplorer(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  await tree.locator('[data-path="server/src/session/chatMentions.ts"]').click();
  await tree.locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content.locator('.cm-lintRange-error')).toHaveCount(1);

  await content.click();
  await page.keyboard.press('ControlOrMeta+Shift+M');
  const panel = page.getByRole('region', { name: 'Problems' });
  await expect(panel.getByRole('status')).toHaveText('3 problems in 2 files');
  const rows = panel.getByRole('treeitem');
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0)).toContainText('server/src/session/chatMentions.ts');
  await expect(rows.nth(1)).toContainText('Mentions warning');
  await page.screenshot({ path: info.outputPath('editor-problems.png') });

  await panel.getByRole('button', { name: 'Warnings' }).click();
  await expect(panel.getByRole('status')).toHaveText('2 problems in 2 files');
  await panel.getByRole('searchbox', { name: 'Filter problems' }).fill('compaction');
  await expect(panel.getByRole('status')).toHaveText('1 problem in 1 file');
  await panel.getByRole('searchbox', { name: 'Filter problems' }).fill('');
  await panel.getByRole('button', { name: 'Warnings' }).click();

  await rows.filter({ hasText: 'Mentions error' }).click();
  await expect(content).toContainText('mentions = []');
  await expect(page.locator('.cd-pane .cm-activeLine')).toHaveCount(1);

  await content.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('F8');
  await expect(content).toContainText('limit = 10');
  await content.click();
  await page.keyboard.press('Shift+F8');
  await expect(content.locator('.cm-lintRange-error')).toBeVisible();
  await page.keyboard.press('Shift+F8');
  await expect(content).toContainText('mentions = []');
});

test('conflict blocks: tinted halves and Accept Incoming replaces the block in one undo step', async ({
  page,
}, info) => {
  const path = 'server/src/session/compaction.ts';
  const content = ['a', '<<<<<<< HEAD', 'mine', '=======', 'theirs', '>>>>>>> topic', 'b', ''].join('\n');
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content, original: content, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/git/status',
    async (r) => {
      const json = await (await r.fetch()).json();
      return r.fulfill({
        json: { ...json, files: [...json.files, { path, status: 'M', staged: false, conflict: true }] },
      });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator(`[data-path="${path}"]`).click();
  const pane = page.locator('.cd-pane');
  await expect(pane.locator('.cd-conflict-current')).toHaveText('mine');
  await expect(pane.locator('.cd-conflict-incoming')).toHaveText('theirs');
  await expect(pane.locator('.cd-conflict-marker')).toHaveCount(3);
  await pane.screenshot({ path: info.outputPath('editor-conflict.png') });
  await pane.locator('.cd-conflict-actions').getByRole('button', { name: 'Accept Incoming' }).click();
  const text = pane.locator('.cm-content');
  await expect(text).toHaveText('atheirsb');
  await expect(pane.locator('.cd-conflict-actions')).toHaveCount(0);
  await page.keyboard.press('Meta+z');
  await expect(pane.locator('.cd-conflict-actions')).toHaveCount(1);
  await expect(pane.locator('.cd-conflict-current')).toHaveText('mine');
});
