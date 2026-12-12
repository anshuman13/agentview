import { expect, test } from './test';
import { loginNew, loginOld, openExplorer, patchJson, tree } from './screens';

// The Editor tab (docs/features/editor.md): the file view, its aids, status bar, settings and the views nothing may lose.

test('editor aids: folding, guides, rulers, bracket colours and cursors in both themes', async ({ page }, info) => {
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
  await page.addInitScript(() => localStorage.setItem('agentview.rulers', JSON.stringify('24, 40')));
  // A theme change rebuilds the editor, so each theme runs the whole check.
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await openExplorer(page);
    await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
    const content = page.locator('.cd-pane .cm-content');
    await expect(content).toContainText('class Queue');
    await expect(page.locator('.cd-pane .cd-guides').first()).toBeVisible();
    await expect(page.locator('.cd-pane .cd-ruler')).toHaveCount(2);
    await expect(page.locator('.cd-pane .cd-bracket-2').first()).toBeVisible();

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

test('a project .editorconfig sets tabs, line endings and save actions', async ({ page }) => {
  const puts: string[] = [];
  await page.route(
    (u) => u.pathname === '/api/editor-config',
    (r) =>
      r.fulfill({
        json: {
          editorconfig: [
            {
              dir: '',
              text: 'root = true\n[*]\nindent_style = space\n[*.{ts,tsx}]\nindent_style = tab\ntab_width = 3\nend_of_line = crlf\ninsert_final_newline = true\ntrim_trailing_whitespace = true\n',
            },
          ],
          settings: { 'editor.tabSize': 8 },
        },
      }),
  );
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      if (r.request().method() !== 'PUT') return r.fulfill({ json: { content: 'if (a) {  ', mtime: 1 } });
      puts.push(r.request().postData() ?? '');
      return r.fulfill({ json: { mtime: 2 } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('if (a)');
  const bar = page.locator('footer.statusbar');
  await expect(bar.getByText('Tab Size: 3')).toBeVisible();
  await expect(bar.getByText('CRLF')).toBeVisible();
  await bar.getByText('Tab Size: 3').hover();
  await expect(page.getByRole('tooltip')).toHaveText('Select Indentation (from .editorconfig)');

  await content.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('b');
  await page.keyboard.press('Meta+s');
  await expect.poll(() => puts).toEqual(['if (a) {\r\n\tb\r\n']);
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

  // The diff edits the buffer: revert is one undo step, typing updates the hunks, Cmd+S writes.
  const lines = pane.locator('.cm-line');
  await lines.filter({ hasText: 'ttl = 3600' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Revert this change' }).click();
  await expect(lines.filter({ hasText: 'const ttl = 60;' })).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Save' })).toBeVisible();
  await lines.filter({ hasText: 'return find(id);' }).click();
  await page.keyboard.press('Meta+z');
  await expect(lines.filter({ hasText: 'ttl = 3600' })).toBeVisible();
  await page.keyboard.press('Meta+Shift+z');
  await expect(lines.filter({ hasText: 'const ttl = 60;' })).toBeVisible();
  const first = lines.filter({ hasText: 'import { find }' }).first();
  await expect(first).not.toHaveClass(/cm-changedLine/);
  await first.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' // x');
  await expect(lines.filter({ hasText: '"./users"; // x' })).toHaveClass(/cm-changedLine/);
  await expect(pane.locator('.cm-deletedLine').filter({ hasText: 'import { find }' })).toBeVisible();
  await pane.screenshot({ path: info.outputPath('editor-diff-edit.png') });
  await page.keyboard.press('Meta+s');
  await expect.poll(() => puts.length).toBe(1);
  expect(puts[0].body).toContain('const ttl = 60;');
  expect(puts[0].body).toContain('"./users"; // x');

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
      r.fulfill({ json: { content: text[new URL(r.request().url()).searchParams.get('path') ?? ''] ?? '', mtime: 1 } }),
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
  // Stage Change posts the index text (here HEAD's) with only this block applied.
  await page.route(
    (u) => u.pathname === '/api/git/file',
    (r) => r.fulfill({ json: { exists: true, binary: false, content: original } }),
  );
  const staged = page.waitForRequest((r) => r.url().includes('/api/git/stage-hunk'));
  await page.route(
    (u) => u.pathname === '/api/git/stage-hunk',
    (r) => r.fulfill({ json: { ok: true } }),
  );
  await page.locator('.cd-peek').getByRole('button', { name: 'Stage Change', exact: true }).click();
  expect((await staged).postDataJSON()).toEqual({
    path: 'server/src/session/compaction.ts',
    content: original.replace('let sum = 0;', 'let sum = 1;'),
  });
  // Unstage Change posts the index text with that block back to HEAD's lines.
  await page.route(
    (u) => u.pathname === '/api/git/file',
    (r) =>
      r.fulfill({ json: { exists: true, binary: false, content: original.replace('let sum = 0;', 'let sum = 1;') } }),
  );
  const unstaged = page.waitForRequest((r) => r.url().includes('/api/git/unstage-hunk'));
  await page.route(
    (u) => u.pathname === '/api/git/unstage-hunk',
    (r) => r.fulfill({ json: { ok: true } }),
  );
  await page.locator('.cd-peek').getByRole('button', { name: 'Unstage Change' }).click();
  expect((await unstaged).postDataJSON()).toEqual({ path: 'server/src/session/compaction.ts', content: original });
  await page.locator('.cd-peek').getByRole('button', { name: 'Revert Change' }).click();
  await expect(content_).toContainText('let sum = 0;');
  await expect(page.locator('.cd-pane .cd-chg-modify')).toHaveCount(0);
  await expect(page.locator('.cd-pane').getByRole('button', { name: 'Save', exact: true })).toBeVisible();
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
  await patchJson<{ files: unknown[] }>(page, '/api/git/status', (json) => ({
    ...json,
    files: [...json.files, { path, status: 'M', staged: false, conflict: true }],
  }));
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

test('large file: features off, note in the file bar, scrolling to the end stays fast', async ({ page }, info) => {
  const lines = Array.from({ length: 100_000 }, (_, i) => `export const v${i} = f({ a: [${i}, (1 + 2)] }); // n`);
  const code = `${lines.join('\n')}\n// end of file\n`;
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.addInitScript(() => localStorage.setItem('agentview.minimap', 'true'));
  await openExplorer(page);
  const opened = Date.now();
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('export const v0 =');
  const open = Date.now() - opened;
  await expect(page.locator('.cd-pane .cd-bar').getByText('Large file: some features are off')).toBeVisible();
  await page.locator('.cd-pane .cd-bar').screenshot({ path: info.outputPath('editor-large-file.png') });
  for (const off of ['.cd-bracket-0', '.cd-minimap', '.cd-sticky', '.cd-ts'])
    await expect(page.locator(`.cd-pane ${off}`)).toHaveCount(0);

  const scrolled = Date.now();
  for (let step = 1; step <= 20; step++)
    await page.locator('.cd-pane .cm-scroller').evaluate((el, f) => {
      el.scrollTop = el.scrollHeight * f;
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, step / 20);
  await expect(content).toContainText('// end of file');
  const scroll = Date.now() - scrolled;
  info.annotations.push({ type: 'timing', description: `open ${open} ms, scroll to end ${scroll} ms` });
  console.log(`large file: open ${open} ms, scroll to end ${scroll} ms`);
  expect(scroll).toBeLessThan(3000);
});

test('links and color swatches: Cmd+click opens a URL, the picker rewrites a color in one undo step', async ({
  page,
}, info) => {
  const code = [
    '// Docs: https://example.com/colors',
    "const accent = '#2f6bd8';",
    "const shade = 'rgba(0, 0, 0, 0.12)';",
    "const ring = 'oklch(0.7 0.15 250)';",
    "const label = 'hsl(120, 50%, 40%)';",
    '',
  ].join('\n');
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.addInitScript(() => {
    window.open = (url) => {
      (window as unknown as { opened: unknown }).opened = String(url);
      return null;
    };
  });
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await openExplorer(page);
    await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
    const pane = page.locator('.cd-pane');
    await expect(pane.locator('.cd-swatch')).toHaveCount(4);
    await pane.locator('.cd-link').hover();
    await expect(page.locator('.cd-link-hint')).toHaveText('Follow link (⌘ + click)');
    await pane.screenshot({ path: info.outputPath(`editor-colors-${scheme}.png`) });
  }
  const pane = page.locator('.cd-pane');
  await pane.locator('.cd-link').click({ modifiers: ['Meta'] });
  expect(await page.evaluate(() => (window as unknown as { opened: unknown }).opened)).toBe(
    'https://example.com/colors',
  );
  const text = pane.locator('.cm-content');
  await pane.locator('.cd-swatch input').nth(1).fill('#ff8000');
  await expect(text).toContainText("'rgba(255, 128, 0, 0.12)'");
  await pane.locator('.cd-swatch input').first().fill('#00ff00');
  await expect(text).toContainText("'#00ff00'");
  await text.click();
  await page.keyboard.press('Meta+z');
  await expect(text).toContainText("'#2f6bd8'");
  await expect(text).toContainText("'rgba(255, 128, 0, 0.12)'");
});

test('Unicode highlight: boxes invisible and look-alike characters, hover replaces one', async ({ page }, info) => {
  const code = ['const p\u0430th = "a\u200bb";', '// \u0440 in a comment is fine', ''].join('\n');
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await openExplorer(page);
    await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
    const pane = page.locator('.cd-pane');
    await expect(pane.locator('.cd-unicode')).toHaveCount(2);
    await pane.locator('.cd-unicode').first().hover();
    await expect(page.locator('.cd-unicode-hint')).toContainText('U+0430 Cyrillic Small Letter A');
    await pane.screenshot({ path: info.outputPath(`editor-unicode-${scheme}.png`) });
  }
  await page.locator('.cd-unicode-hint button').click();
  await expect(page.locator('.cd-pane .cm-content')).toContainText('const path');
  await expect(page.locator('.cd-pane .cd-unicode')).toHaveCount(1);
});

test('Markdown authoring: link path and heading completions, URL paste, missing link warning', async ({ page }) => {
  const text: Record<string, string> = {
    'README.md': '# Notes\n\nRead more here\n[bad](nope.md)\n',
    'docs/guide.md': '# Getting Started\n\n## Install\n',
  };
  await page.route(
    (u) => u.pathname === '/api/files',
    (r) => r.fulfill({ json: ['README.md', 'docs/guide.md', 'docs/img/logo.png', 'server/src/session/compaction.ts'] }),
  );
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) =>
      r.fulfill({ json: { content: text[new URL(r.request().url()).searchParams.get('path') ?? ''] ?? '', mtime: 1 } }),
  );
  await openExplorer(page);
  const pane = page.locator('.cd-pane');
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="README.md"]').click();
  await pane.getByRole('button', { name: 'Show the Markdown source' }).click();
  const content = pane.locator('.cm-content');
  await expect(content).toContainText('Read more here');
  await expect(pane.locator('.cm-lintRange-warning')).toHaveCount(1);

  await content.getByText('# Notes').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' [g](');
  const options = page.locator('.cm-tooltip-autocomplete li');
  await expect(options.first()).toHaveText(/docs\//);
  // Enter accepts once the list has been open for its interaction delay.
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await expect(options.filter({ hasText: 'guide.md' })).toBeVisible();
  await page.keyboard.type('gu');
  await expect(options.first()).toHaveText('guide.md');
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await page.keyboard.type('#');
  await expect(options.filter({ hasText: 'getting-started' })).toBeVisible();
  await page.keyboard.type('ins');
  await expect(options.first()).toHaveText('install');
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await expect(pane.locator('.cm-line').first()).toContainText('# Notes [g](docs/guide.md#install');

  await content.getByText('Read more here').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Alt+ArrowLeft');
  await content.evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'https://example.com/more');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(content).toContainText('Read more [here](https://example.com/more)');

  await page.keyboard.press('ControlOrMeta+Shift+M');
  const panel = page.getByRole('region', { name: 'Problems' });
  await expect(panel.getByRole('status')).toHaveText('1 problem in 1 file');
  await expect(panel.getByRole('treeitem').nth(1)).toContainText("No file found at 'nope.md'");
});

test('F7 and Shift+F7 step through the differences of inline and split diffs', async ({ page }) => {
  const old = Array.from({ length: 90 }, (_, i) => `const line${i + 1} = ${i + 1};`);
  const now = old.map((l, i) => ([9, 44, 79].includes(i) ? l.replace(' = ', ' = 100 + ') : l));
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: now.join('\n'), original: old.join('\n'), mtime: 1 } }),
  );
  await page.goto('/');
  await page.locator('.activitybar [data-view="changes"]').click();
  await page.locator('.scm-file').filter({ hasText: 'login.ts' }).click();
  const pane = page.locator('.cd-pane');
  const collapsed = pane.locator('.cm-collapsedLines');
  await expect(collapsed.first()).toBeVisible();
  const folds = await collapsed.count();
  const active = pane.locator('.cm-activeLine');

  await pane.locator('.cm-line').filter({ hasText: 'line10 = 100' }).click();
  await page.keyboard.press('F7');
  await expect(active).toContainText('line45 = 100');
  await page.keyboard.press('F7');
  await expect(active).toContainText('line80 = 100');
  await page.keyboard.press('F7');
  await expect(active).toContainText('line10 = 100');
  await page.keyboard.press('Shift+F7');
  await expect(active).toContainText('line80 = 100');
  await page.keyboard.press('Alt+F5');
  await expect(active).toContainText('line10 = 100');
  await expect(collapsed).toHaveCount(folds);

  await pane.getByRole('button', { name: 'Show the change side by side' }).click();
  const b = pane.locator('.cm-merge-b');
  await b.locator('.cm-line').filter({ hasText: 'line10 = 100' }).click();
  await page.keyboard.press('F7');
  await expect(b.locator('.cm-activeLine')).toContainText('line45 = 100');
  await page.keyboard.press('Shift+Alt+F5');
  await expect(b.locator('.cm-activeLine')).toContainText('line10 = 100');
  await page.keyboard.press('Shift+F7');
  await expect(b.locator('.cm-activeLine')).toContainText('line80 = 100');
  await expect(pane.locator('.cm-merge-a .cm-line').filter({ hasText: 'line80 = 80' })).toBeInViewport();
  await expect(b.locator('.cm-collapsedLines')).toHaveCount(folds);
});
