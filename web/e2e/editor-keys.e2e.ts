import { expect, type Page, test } from './test';
import { openExplorer } from './screens';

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
