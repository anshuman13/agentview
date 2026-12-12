import { expect, type Page, test } from './test';
import { editorFiles, openExplorer } from './screens';

// Editor keys and palette commands that only unit tests covered (docs/features/keyboard.md, Editor).

async function open(page: Page, code: string) {
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText(code.split('\n')[0]);
  const lines = page.locator('.cd-pane .cm-line');
  // An empty line's innerText is a newline.
  const shown = () => lines.allInnerTexts().then((t) => t.map((l) => l.replace('\n', '')));
  return { content, shown };
}

async function command(page: Page, label: string) {
  await page.keyboard.press('Meta+Shift+p');
  await page.keyboard.type(label);
  await expect(page.locator('.palette')).toContainText(label);
  await page.keyboard.press('Enter');
}

test('line keys and text transforms edit the lines like VS Code', async ({ page }) => {
  const { content, shown } = await open(page, 'const b = 2;\nconst a = 1;\nconst a = 1;\n');
  await content.getByText('const b = 2;').click();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(shown).toEqual(['const a = 1;', 'const b = 2;', 'const a = 1;', '']);
  await page.keyboard.press('Shift+Alt+ArrowUp');
  await expect.poll(shown).toEqual(['const a = 1;', 'const b = 2;', 'const b = 2;', 'const a = 1;', '']);
  await page.keyboard.press('Meta+/');
  await expect.poll(shown).toEqual(['const a = 1;', '// const b = 2;', 'const b = 2;', 'const a = 1;', '']);
  await page.keyboard.press('Meta+z');

  await page.keyboard.press('Meta+a');
  await command(page, 'Delete Duplicate Lines');
  await expect.poll(shown).toEqual(['const a = 1;', 'const b = 2;', '']);
  await page.keyboard.press('Meta+a');
  await command(page, 'Sort Lines Descending');
  await expect.poll(shown).toEqual(['const b = 2;', 'const a = 1;', '']);

  await content.getByText('const b = 2;').click();
  await page.keyboard.press('Meta+l');
  await command(page, 'Transform to Uppercase');
  await expect.poll(shown).toEqual(['CONST B = 2;', 'const a = 1;', '']);
  await page.keyboard.press('Meta+z');
  await content.getByText('const b = 2;').click();
  await page.keyboard.press('Control+j');
  await expect.poll(shown).toEqual(['const b = 2; const a = 1;', '']);
  await page.keyboard.press('Meta+]');
  await expect.poll(shown).toEqual(['  const b = 2; const a = 1;', '']);
  await page.keyboard.press('Meta+Enter');
  await page.keyboard.type('x;');
  await expect.poll(shown).toEqual(['  const b = 2; const a = 1;', '  x;', '']);
});

test('fold levels, block comment folds, Expand Selection, Go to Bracket and word wrap', async ({ page }) => {
  const code = [
    '/**',
    ' * Docs.',
    ' */',
    'export class Queue {',
    '  push(item: string) {',
    '    if (item) {',
    '      this.items.push(item);',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n');
  const { content } = await open(page, code);
  const placeholders = page.locator('.cd-pane .cm-foldPlaceholder');

  await content.getByText('* Docs.').click();
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+2');
  await expect(placeholders).toHaveCount(1);
  await expect(content).not.toContainText('this.items.push');
  await expect(content).toContainText('export class Queue');
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+j');
  await expect(placeholders).toHaveCount(0);

  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+/');
  await expect(placeholders).toHaveCount(1);
  await expect(content).not.toContainText('Docs.');
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+j');
  await expect(content).toContainText('Docs.');

  await content.getByText('this.items.push(item);').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Control+Shift+Meta+ArrowRight');
  await page.keyboard.press('Control+Shift+Meta+ArrowRight');
  const selected = () => page.evaluate(() => getSelection()?.toString() ?? '');
  await expect.poll(selected).toContain('this.items');
  await page.keyboard.press('Control+Shift+Meta+ArrowLeft');
  await page.keyboard.press('Control+Shift+Meta+ArrowLeft');

  await content.getByText('if (item) {').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Meta+Shift+\\');
  await page.keyboard.type('X');
  await expect(content).toContainText('X}');

  await expect(content).not.toHaveClass(/cm-lineWrapping/);
  await page.keyboard.press('Alt+KeyZ');
  await expect(content).toHaveClass(/cm-lineWrapping/);
});

test('occurrence, cursor and comment keys, more transforms', async ({ page }) => {
  const { content, shown } = await open(page, 'let x = 1;\nlet y = x + x;\n');
  const inX = async () => {
    await content.getByText('let x = 1;').click();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
  };
  await inX();
  await page.keyboard.press('Meta+d');
  await page.keyboard.press('Meta+Shift+l');
  await page.keyboard.type('z');
  await expect.poll(shown).toEqual(['let z = 1;', 'let y = z + z;', '']);
  await page.keyboard.press('Meta+z');
  await inX();
  await page.keyboard.press('Meta+F2');
  await page.keyboard.type('w');
  await expect.poll(shown).toEqual(['let w = 1;', 'let y = w + w;', '']);
  await page.keyboard.press('Meta+z');
  await inX();
  await page.keyboard.press('Meta+d');
  await page.keyboard.press('Meta+d');
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+d');
  await page.keyboard.type('q');
  await expect.poll(shown).toEqual(['let q = 1;', 'let y = x + q;', '']);
  await page.keyboard.press('Meta+z');

  await content.getByText('let x = 1;').click();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+End');
  await page.keyboard.press('Shift+Alt+KeyI');
  await page.keyboard.type('!');
  await expect.poll(shown).toEqual(['let x = 1;!', 'let y = x + x;!', '']);
  await page.keyboard.press('Meta+z');

  await content.getByText('let x = 1;').click();
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+c');
  await expect.poll(shown).toEqual(['// let x = 1;', 'let y = x + x;', '']);
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+u');
  await expect.poll(shown).toEqual(['let x = 1;', 'let y = x + x;', '']);
  await page.keyboard.press('Meta+l');
  await page.keyboard.press('Shift+Alt+KeyA');
  await expect.poll(shown).toContain('/* let x = 1;');
  await page.keyboard.press('Meta+z');

  await content.getByText('let y = x + x;').click();
  await page.keyboard.press('Shift+Alt+ArrowDown');
  await expect.poll(shown).toEqual(['let x = 1;', 'let y = x + x;', 'let y = x + x;', '']);
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(shown).toEqual(['let y = x + x;', 'let x = 1;', 'let y = x + x;', '']);
  await page.keyboard.press('Meta+Shift+Enter');
  await page.keyboard.type('  Ab cd  ');
  await expect.poll(shown).toEqual(['  Ab cd  ', 'let y = x + x;', 'let x = 1;', 'let y = x + x;', '']);
  await page.keyboard.press('Meta+[');
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+x');
  await expect.poll(shown).toEqual(['Ab cd', 'let y = x + x;', 'let x = 1;', 'let y = x + x;', '']);
  await page.keyboard.press('Meta+l');
  await command(page, 'Transform to Lowercase');
  await expect.poll(shown).toContain('ab cd');
  await command(page, 'Transform to Title Case');
  await expect.poll(shown).toContain('Ab Cd');
  await command(page, 'Duplicate Selection');
  await expect.poll(shown).toContain('Ab Cd');
  await expect.poll(() => shown().then((l) => l.filter((s) => s === 'Ab Cd').length)).toBe(2);
  await page.keyboard.press('Meta+a');
  await command(page, 'Sort Lines Ascending');
  await expect.poll(shown).toEqual(['Ab Cd', 'Ab Cd', 'let x = 1;', 'let y = x + x;', 'let y = x + x;', '']);

  await page.keyboard.press('Meta+k');
  await page.keyboard.press('m');
  await expect(page.getByRole('option', { name: 'Python', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('fold and unfold the block at the caret, recursively and toggled; F3 finds the next match', async ({ page }) => {
  const code = ['function a() {', '  if (x) {', '    run(x);', '  }', '}', 'run(y);', ''].join('\n');
  const { content } = await open(page, code);
  const placeholders = page.locator('.cd-pane .cm-foldPlaceholder');
  await content.getByText('run(x);').click();
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+BracketLeft');
  await expect(placeholders).toHaveCount(1);
  await expect(content).not.toContainText('run(x);');
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+BracketRight');
  await expect(placeholders).toHaveCount(0);
  await content.getByText('run(x);').click();
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+l');
  await expect(placeholders).toHaveCount(1);
  await expect(content).not.toContainText('run(x);');
  await page.keyboard.press('Meta+Alt+BracketRight');
  await expect(placeholders).toHaveCount(0);

  await content.getByText('function a() {').click();
  await page.keyboard.press('Meta+f');
  await page.keyboard.type('run');
  await page.keyboard.press('Escape');
  await page.keyboard.press('F3');
  await page.keyboard.type('go');
  await expect(content).toContainText('go(y);');
  await page.keyboard.press('Shift+F3');
  await page.keyboard.type('do');
  await expect(content).toContainText('do(x);');
});

test('Fold Levels 1 and 3 to 7 fold the blocks at that depth', async ({ page }) => {
  const opens = ['function a() {', ...[1, 2, 3, 4, 5, 6].map((n) => `${'  '.repeat(n)}if (x${n}) {`)];
  const closes = [6, 5, 4, 3, 2, 1, 0].map((n) => `${'  '.repeat(n)}}`);
  const code = [...opens, '              run(x);', ...closes, 'done();', ''].join('\n');
  const { content } = await open(page, code);
  const placeholders = page.locator('.cd-pane .cm-foldPlaceholder');
  for (const n of [1, 3, 4, 5, 6, 7]) {
    await content.getByText('done();').click();
    await page.keyboard.press('Meta+k');
    await page.keyboard.press(`Meta+${n}`);
    await expect(placeholders).toHaveCount(1);
    await expect(content).toContainText(opens[n - 1].trim());
    await expect(content).not.toContainText(n < 7 ? `if (x${n})` : 'run(x);');
    await page.keyboard.press('Meta+k');
    await page.keyboard.press('Meta+j');
    await expect(placeholders).toHaveCount(0);
  }
});

test('Format Selection formats the caret line; find Preserve Case and Up/Down query history', async ({ page }) => {
  await page.route(
    (u) => u.pathname === '/api/format',
    (r) => r.fulfill({ json: { text: 'if (name) {\n  run(name);\n  stop(Name);\n}\n' } }),
  );
  const { content, shown } = await open(page, 'if (name) {\nrun(name);\nstop(Name);\n}\n');
  await content.getByText('run(name);').click();
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Meta+f');
  await expect.poll(shown).toEqual(['if (name) {', '  run(name);', 'stop(Name);', '}', '']);

  await page.keyboard.press('Meta+Alt+KeyF');
  const widget = page.getByRole('search', { name: 'Find in file' });
  const find = widget.getByRole('textbox', { name: 'Find' });
  await find.fill('name');
  await widget.getByRole('textbox', { name: 'Replace' }).fill('item');
  await widget.getByRole('button', { name: 'Preserve Case' }).click();
  await widget.getByRole('button', { name: 'Replace All' }).click();
  await expect.poll(shown).toEqual(['if (item) {', '  run(item);', 'stop(Item);', '}', '']);
  await find.fill('stop');
  await find.press('Escape');
  await expect(widget).toBeHidden();

  await page.keyboard.press('Meta+f');
  await expect(find).toBeFocused();
  await find.press('ArrowUp');
  await expect(find).toHaveValue('stop');
  await find.press('ArrowUp');
  await expect(find).toHaveValue('name');
  await find.press('ArrowDown');
  await expect(find).toHaveValue('stop');
});

test('Cmd+F12 goes to the implementation, mouse back and forward, Type Definition, Ctrl+Space', async ({ page }) => {
  const code = 'import { mentions } from "./chatMentions";\nexport const count = mentions.length;\n';
  const target = { spans: [{ path: 'server/src/session/chatMentions.ts', line: 1, col: 14, endLine: 1, endCol: 22 }] };
  const ops: string[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({ json: { content: path.endsWith('compaction.ts') ? code : editorFiles[path], mtime: 1 } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const { op } = r.request().postDataJSON() as { op: string };
      ops.push(op);
      if (op === 'implementation' || op === 'typeDefinition') return r.fulfill({ json: target });
      if (op === 'completions')
        return r.fulfill({ json: { completions: [{ name: 'mentionCount', kind: 'const', sort: '11' }] } });
      return r.fulfill({ json: { error: 'stub' } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  const mouse = (button: number) =>
    content.evaluate((e, b) => {
      e.dispatchEvent(new MouseEvent('mousedown', { button: b, bubbles: true }));
      e.dispatchEvent(new MouseEvent('mouseup', { button: b, bubbles: true }));
    }, button);
  await content.getByText('export const count = mentions.length;').click();
  await page.keyboard.press('End');
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowLeft');

  await page.keyboard.press('Meta+F12');
  await expect(content).toContainText('mentions = []');
  expect(ops).toContain('implementation');
  await mouse(3);
  await expect(content).toContainText('count = mentions.length');
  await mouse(4);
  await expect(content).toContainText('mentions = []');
  await mouse(3);
  await expect(content).toContainText('count = mentions.length');

  await content.click();
  await command(page, 'Go to Type Definition');
  await expect(content).toContainText('mentions = []');
  expect(ops).toContain('typeDefinition');
  await mouse(3);
  await expect(content).toContainText('count = mentions.length');

  await content.getByText('export const count = mentions.length;').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+Space');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('mentionCount');
  await page.keyboard.press('Escape');
});

test('Compare with Saved, Ctrl+Tab, tab menu Close Saved and Close Others', async ({ page }) => {
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: 'export const x = 1;\n', mtime: 1 } }),
  );
  await openExplorer(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  const strip = page.getByRole('tablist', { name: 'Editor' });
  const tab = (name: string) => strip.getByRole('tab', { name: new RegExp(`^${name.replace('.', '\\.')}\\b`) });
  const row = (f: string) => tree.locator(`[data-path="server/src/session/${f}"]`);
  for (const f of ['build.ts', 'chatMentions.ts', 'compaction.ts']) await row(f).dblclick();
  await expect(strip.getByRole('tab')).toHaveCount(4);

  const pane = page.locator('.cd-pane');
  await pane.locator('.cm-content').click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('export const y = 2;');
  await command(page, 'File: Compare with Saved');
  const closeCompare = page.getByRole('button', { name: 'Close Compare with Saved' });
  await expect(closeCompare).toBeVisible();
  await expect(pane.getByRole('insertion')).toContainText('export const y = 2;');
  await closeCompare.click();
  await expect(closeCompare).toBeHidden();

  await page.keyboard.press('Control+Tab');
  await expect(tab('login.ts')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Tab');
  await expect(tab('build.ts')).toHaveAttribute('aria-selected', 'true');

  await tab('compaction.ts').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Close Saved' }).click();
  await expect(strip.getByRole('tab')).toHaveCount(1);
  await expect(tab('compaction.ts')).toBeVisible();
  await row('build.ts').dblclick();
  await tab('build.ts').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Close Others' }).click();
  await page
    .getByRole('alertdialog', { name: 'Save the changes to compaction.ts?' })
    .getByRole('button', { name: "Don't Save" })
    .click();
  await expect(strip.getByRole('tab')).toHaveCount(1);
  await expect(tab('build.ts')).toBeVisible();
});

test('Outline Sort By orders the symbols by position, name or category', async ({ page }) => {
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const { op } = r.request().postDataJSON() as { op: string };
      if (op !== 'navtree') return r.fulfill({ json: { error: 'stub' } });
      return r.fulfill({
        json: {
          symbols: [
            { name: 'zeta', kind: 'function', line: 1, col: 17, depth: 0, endLine: 1, endCol: 27 },
            { name: 'Beta', kind: 'class', line: 2, col: 14, depth: 0, endLine: 2, endCol: 20 },
            { name: 'alpha', kind: 'function', line: 3, col: 17, depth: 0, endLine: 3, endCol: 27 },
          ],
        },
      });
    },
  );
  await page.addInitScript(() => localStorage.setItem('explorer.outline', 'true'));
  await open(page, 'export function zeta() {}\nexport class Beta {}\nexport function alpha() {}\n');
  const rows = page.locator('.ex-outline-list .lr');
  await expect(rows).toHaveText(['zeta', 'Beta', 'alpha']);
  const sortBy = async (label: string) => {
    await page.locator('.ex-outline').getByRole('button', { name: 'Outline' }).hover();
    await page.locator('.ex-outline').getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: label }).click();
  };
  await sortBy('Sort By: Name');
  await expect(rows).toHaveText(['alpha', 'Beta', 'zeta']);
  await sortBy('Sort By: Category');
  await expect(rows).toHaveText(['Beta', 'alpha', 'zeta']);
  await sortBy('Sort By: Position');
  await expect(rows).toHaveText(['zeta', 'Beta', 'alpha']);
});
