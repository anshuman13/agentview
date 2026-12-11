import { expect, test } from './test';
import { editorFiles, openExplorer } from './screens';

// The Editor tab (docs/features/editor.md): file tabs and the split editor.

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
  const row = (f: string) => tree.locator(`[data-path="server/src/session/${f}"]`);
  await row('build.ts').click();
  await expect(tab('build.ts')).toHaveClass(/preview/);
  await row('chatMentions.ts').click();
  await expect(tab('build.ts')).toBeHidden();
  await expect(tab('chatMentions.ts')).toHaveClass(/preview/);
  await tab('chatMentions.ts').dblclick();
  await expect(tab('chatMentions.ts')).not.toHaveClass(/preview/);
  await row('build.ts').dblclick();
  await expect(tab('build.ts')).not.toHaveClass(/preview/);
  await row('compaction.ts').click();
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
  await expect(tab('compaction.ts')).not.toHaveClass(/preview/);
  await page.locator('.editor-group').screenshot({ path: info.outputPath('editor-tabs.png') });

  await tab('chatMentions.ts').click({ button: 'middle' });
  await expect(tab('chatMentions.ts')).toBeHidden();
  await page.keyboard.press('Meta+Shift+T');
  await expect(tab('chatMentions.ts')).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('Meta+w');
  await expect(tab('chatMentions.ts')).toBeHidden();
  await expect(tab('compaction.ts')).toHaveAttribute('aria-selected', 'true');

  await tree.locator('[data-path="server/src/session/styles.css"]').click();
  await expect(tab('styles.css')).toHaveClass(/preview/);
  await content.click();
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Enter');
  await expect(tab('styles.css')).not.toHaveClass(/preview/);
  await expect(tab('styles.css').locator('.ui-tab-close.dirty')).toHaveCount(0);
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
        json: { content: editorFiles[path] ?? 'export const x = 1;\n', mtime: 1 },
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

test('New Untitled file saves through Save As and the tab takes its name', async ({ page }) => {
  const puts: { path: string; body: string }[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      if (r.request().method() === 'PUT') {
        puts.push({ path, body: r.request().postData() ?? '' });
        return r.fulfill({ json: { mtime: 2 } });
      }
      const text = editorFiles[path] ?? puts.find((p) => p.path === path)?.body;
      return r.fulfill({ json: text === undefined ? { content: '', mtime: 0 } : { content: text, mtime: 1 } });
    },
  );
  await openExplorer(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  const content = page.locator('.cd-pane .cm-content');
  const tabs = page.getByRole('tablist').first();
  await tree.locator('[data-path="server/src/session/compaction.ts"]').click();
  await expect(content).toContainText('limit = 10');

  await page.keyboard.press('Meta+n');
  await expect(tabs.getByRole('tab', { name: /Untitled-1/ })).toBeVisible();
  await expect(content).toHaveText('');
  await content.click();
  await page.keyboard.type('const a = 1;');
  await page.keyboard.press('Meta+s');
  const input = page.getByRole('textbox', { name: 'Save As' });
  await expect(input).toHaveValue('server/src/session/');
  await input.press('End');
  await input.pressSequentially('notes.ts');
  await input.press('Enter');
  await expect.poll(() => puts).toEqual([{ path: 'server/src/session/notes.ts', body: 'const a = 1;' }]);
  await expect(tabs.getByRole('tab', { name: /notes\.ts/ })).toBeVisible();
  await expect(tabs.getByRole('tab', { name: /Untitled-1/ })).toBeHidden();
  await expect(content).toContainText('const a = 1;');

  await content.click();
  await page.keyboard.press('Meta+Shift+s');
  await expect(input).toHaveValue('server/src/session/notes.ts');
  await input.fill('server/src/session/chatMentions.ts');
  await input.press('Enter');
  const ask = page.getByRole('alertdialog', { name: 'chatMentions.ts already exists. Replace it?' });
  await ask.getByRole('button', { name: 'Replace' }).click();
  await expect.poll(() => puts.length).toBe(2);
  expect(puts[1]).toEqual({ path: 'server/src/session/chatMentions.ts', body: 'const a = 1;' });
  await expect(tabs.getByRole('tab', { name: /chatMentions\.ts/ })).toBeVisible();
  await expect(tabs.getByRole('tab', { name: /notes\.ts/ })).toBeHidden();
});

test('Open Preview to the Side: the source stays editable and the other group renders it as you type', async ({
  page,
}, info) => {
  await openExplorer(page);
  await page.route(
    (u) => u.pathname === '/api/dir',
    (r) =>
      new URL(r.request().url()).searchParams.get('path')
        ? r.fallback()
        : r.fulfill({ json: [{ name: 'README.md', dir: false, hidden: false }] }),
  );
  const text = `# Notes\n\nIntro.\n\n${Array.from({ length: 60 }, (_, i) => `Line ${i}.\n`).join('\n')}\n## Last\n\nEnd.\n`;
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: text, mtime: 1 } }),
  );
  await page.reload();
  await page.locator('.activitybar [data-view="explorer"]').click();
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="README.md"]').dblclick();
  await page.getByRole('button', { name: 'Show the Markdown source' }).click();
  const groups = page.locator('.cd-group');
  const source = groups.nth(0).locator('.cm-content');
  await source.click();
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('v');
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(0)).toHaveClass(/focused/);
  const doc = groups.nth(1).locator('article.doc');
  await expect(doc.locator('h1')).toHaveText(/Notes/);
  await expect(source).toBeVisible();

  await source.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('\n## Typed heading\n');
  await expect(doc.locator('h2', { hasText: 'Typed heading' })).toBeInViewport();
  await page.locator('.editor-group').screenshot({ path: info.outputPath('editor-preview-side.png') });
});

test('Compare Files: select one file, compare with another, swap sides, Esc returns to the file', async ({
  page,
}, info) => {
  const texts: Record<string, string> = {
    'server/src/session/build.ts': 'export const a = 1;\nexport const same = 0;\nexport const left = 2;\n',
    'server/src/session/compaction.ts': 'export const a = 1;\nexport const same = 0;\nexport const right = 3;\n',
  };
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({ json: { content: texts[path] ?? 'x\n', mtime: 1 } });
    },
  );
  await openExplorer(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  const row = (f: string) => tree.locator(`[data-path="server/src/session/${f}"]`);
  await row('build.ts').dblclick();
  await row('build.ts').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Select for Compare' }).click();
  await row('compaction.ts').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Compare with Selected' }).click();

  const strip = page.getByRole('tablist', { name: 'Editor' });
  await expect(strip.getByRole('tab', { name: /build\.ts ↔ compaction\.ts/ })).toHaveAttribute('aria-selected', 'true');
  const pane = page.locator('.cd-compare');
  await expect(pane.locator('.cm-merge-a .cm-changedLine')).toContainText('left = 2');
  await expect(pane.locator('.cm-merge-b .cm-changedLine')).toContainText('right = 3');
  await pane.screenshot({ path: info.outputPath('editor-compare.png') });

  await page.getByRole('button', { name: 'Swap Sides' }).click();
  await expect(strip.getByRole('tab', { name: /compaction\.ts ↔ build\.ts/ })).toBeVisible();
  await expect(pane.locator('.cm-merge-a .cm-changedLine')).toContainText('right = 3');

  await pane.locator('.cm-merge-b .cm-content').click();
  await page.keyboard.press('Escape');
  await expect(pane).toBeHidden();
  await expect(strip.getByRole('tab', { name: /^build\.ts/ })).toHaveAttribute('aria-selected', 'true');
});

test('Move editors between groups: keys split and move, a drag shades and moves, unsaved text follows', async ({
  page,
}, info) => {
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({ json: { content: editorFiles[path] ?? 'export const x = 1;\n', mtime: 1 } });
    },
  );
  await openExplorer(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  const open = (f: string) => tree.locator(`[data-path="server/src/session/${f}"]`).dblclick();
  const left = page.getByRole('tablist', { name: 'Editor', exact: true });
  const right = page.getByRole('tablist', { name: 'Editor group 2' });
  const groups = page.locator('.cd-group');
  await open('compaction.ts');
  await open('chatMentions.ts');
  await page.locator('.cd-pane .cm-content').click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('// moved');

  await page.keyboard.press('Control+Meta+ArrowRight');
  await expect(groups).toHaveCount(2);
  const mentions = right.getByRole('tab', { name: /^chatMentions\.ts/ });
  await expect(mentions).toHaveAttribute('aria-selected', 'true');
  await expect(mentions.locator('.ui-tab-close.dirty')).toBeVisible();
  await expect(left.getByRole('tab', { name: /^chatMentions\.ts/ })).toHaveCount(0);
  await expect(groups.nth(1).locator('.cm-content')).toContainText('// moved');

  const compaction = left.getByRole('tab', { name: /^compaction\.ts/ });
  await compaction.hover();
  await page.mouse.down();
  const box = await groups.nth(1).boundingBox();
  if (!box) throw new Error('no right group');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
  await expect(groups.nth(1)).toHaveClass(/drop-target/);
  await page.locator('.editor-group').screenshot({ path: info.outputPath('editor-move-drag.png') });
  await page.mouse.up();
  await expect(right.getByRole('tab', { name: /^compaction\.ts/ })).toHaveAttribute('aria-selected', 'true');
  await expect(left.getByRole('tab', { name: /^compaction\.ts/ })).toHaveCount(0);
  await expect(groups.nth(1)).not.toHaveClass(/drop-target/);

  await mentions.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to Other Group' }).click();
  await expect(left.getByRole('tab', { name: /^chatMentions\.ts/ }).locator('.ui-tab-close.dirty')).toBeVisible();
  await expect(groups.nth(0)).toHaveClass(/focused/);
});
