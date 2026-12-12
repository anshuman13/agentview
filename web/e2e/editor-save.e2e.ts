import { expect, test } from './test';
import { editorFiles, openExplorer } from './screens';

// The Editor tab (docs/features/editor.md): unsaved text, Save All, hot exit, formatting and the save actions.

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
      return r.fulfill({ json: { content: editorFiles[path] ?? '', mtime: 1 } });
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
  await expect
    .poll(() => puts)
    .toEqual([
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
      return r.fulfill({ json: { content: editorFiles[path] ?? '', mtime: 1 } });
    },
  );
  await openExplorer(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  const content = page.locator('.cd-pane .cm-content');
  for (const [path, text] of Object.entries(editorFiles)) {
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
  const sorted = Object.entries(editorFiles)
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
      return r.fulfill({ json: { content: editorFiles[path] ?? '', mtime: 1 } });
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

const messy = 'export function add(a: number, b: number) {\nreturn a + b;\n      }\n';
const tidy = 'export function add(a: number, b: number) {\n  return a + b;\n}\n';

// Serves `messy` for every file, the formatted text for /api/format, and records PUT bodies.
async function formatRoutes(page: import('@playwright/test').Page) {
  const puts: string[] = [];
  const formats: string[] = [];
  const formatters: (string | undefined)[] = [];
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
      const body = r.request().postDataJSON() as { text: string; formatter?: string; list?: boolean };
      if (body.list)
        return r.fulfill({
          json: {
            formatters: [
              { id: 'biome', label: 'Biome', detail: 'repo root' },
              { id: 'prettier', label: 'Prettier', detail: 'web' },
            ],
          },
        });
      formats.push(body.text);
      formatters.push(body.formatter);
      return r.fulfill({ json: { text: tidy } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('return a + b;');
  return { puts, formats, formatters, content };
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

test('Format Document With... formats with the pick, and the default formatter sticks', async ({ page }) => {
  const { formatters, content } = await formatRoutes(page);
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const run = async (name: string) => {
    await content.click();
    await expect(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
      await expect(palette).toBeVisible({ timeout: 500 });
    }).toPass();
    await page.keyboard.type(name);
    await palette
      .getByRole('option', { name: new RegExp(name.replaceAll('.', '\\.')) })
      .first()
      .click();
  };
  await run('Format Document With...');
  const pick = page.getByRole('dialog', { name: 'Select a formatter' });
  await expect(pick.getByRole('option')).toHaveText([/Biome.*default/, /Prettier/, /Configure Default Formatter/]);
  await pick.getByRole('option', { name: /Prettier/ }).click();
  await expect.poll(() => formatters).toEqual(['prettier']);
  await expect(content).toContainText('  return a + b;');

  await run('Configure Default Formatter...');
  await page
    .getByRole('dialog', { name: /Select a default formatter for TypeScript/ })
    .getByRole('option', { name: /Prettier/ })
    .click();
  await content.click();
  await page.keyboard.press('Shift+Alt+KeyF');
  await expect.poll(() => formatters).toEqual(['prettier', 'prettier']);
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
  // Auto Save only schedules a write while a buffer is dirty: once the file is clean no second write can follow.
  await expect(page.locator('.cd-pane').getByRole('button', { name: 'Save' })).toBeHidden();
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

test('save trims trailing whitespace and final newlines and ends with one newline', async ({ page }) => {
  await page.addInitScript(() => {
    for (const key of ['trimTrailingWhitespace', 'insertFinalNewline', 'trimFinalNewlines'])
      localStorage.setItem(`agentview.${key}`, 'true');
  });
  const puts: string[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      if (r.request().method() === 'PUT') {
        puts.push(r.request().postData() ?? '');
        return r.fulfill({ json: { mtime: 2 } });
      }
      return r.fulfill({ json: { content: 'const a = 1;  \nconst b = 2;\n\n\n', mtime: 1 } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await content.getByText('const b = 2;').click();
  await page.keyboard.press('End');
  await page.keyboard.type('\t ');
  await page.keyboard.press('Meta+s');
  await expect.poll(() => puts).toEqual(['const a = 1;\nconst b = 2;\n']);
});

test('Local History: two saves show in the Timeline, Restore brings the first text back', async ({ page }, info) => {
  const path = 'server/src/session/compaction.ts';
  let disk = editorFiles[path];
  let mtime = 1;
  const snapshots: { id: string; at: number; kind: 'save'; text: string }[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      if (r.request().method() === 'PUT') {
        const at = Date.now() + snapshots.length;
        snapshots.unshift({ id: `${at}-save`, at, kind: 'save', text: disk });
        disk = r.request().postData() ?? '';
        mtime += 1;
        return r.fulfill({ json: { mtime } });
      }
      return r.fulfill({ json: { content: disk, mtime } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/local-history',
    (r) => {
      const id = new URL(r.request().url()).searchParams.get('id');
      if (r.request().method() !== 'GET') return r.fulfill({ json: { kept: false } });
      if (id) return r.fulfill({ json: { text: snapshots.find((s) => s.id === id)?.text ?? '' } });
      return r.fulfill({ json: { entries: snapshots.map(({ text: _, ...e }) => e) } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator(`[data-path="${path}"]`).click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('limit = 10');
  const timeline = page.locator('.ex-timeline');
  await timeline.getByRole('button', { name: 'Timeline' }).click();
  const saves = timeline.locator('[data-source="save"]');

  await content.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('// one');
  await page.keyboard.press('Meta+s');
  await expect(saves).toHaveCount(1);
  await page.keyboard.type(' two');
  await page.keyboard.press('Meta+s');
  await expect(saves).toHaveCount(2);
  await expect(saves.first()).toContainText('Saved');
  await expect(timeline.locator('[data-source="git"]').first()).toBeVisible();
  await timeline.screenshot({ path: info.outputPath('editor-timeline.png') });

  await saves.last().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Restore Contents' }).click();
  await expect.poll(() => content.textContent()).toBe('export const limit = 10;');
  await expect(page.locator('.cd-pane').getByRole('button', { name: 'Save' })).toBeVisible();
  await page.keyboard.press('Meta+z');
  await expect(content).toContainText('// one two');
});

test('Format on paste formats badly indented TypeScript in the paste undo step', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('agentview.formatOnPaste', 'true'));
  const { formats, content } = await formatRoutes(page);
  const lines = page.locator('.cd-pane .cm-line');
  const shown = () => lines.allInnerTexts().then((t) => t.map((l) => l.replace('\n', '')));
  await content.click();
  await page.keyboard.press('Meta+a');
  await content.evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, messy);
  await expect.poll(() => formats).toEqual([messy]);
  await expect.poll(() => shown()).toEqual(tidy.split('\n'));
  await page.keyboard.press('Meta+z');
  await expect.poll(() => shown()).toEqual(messy.split('\n'));
});

test('Format on type re-indents the line after ;', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('agentview.formatOnType', 'true'));
  const { content } = await formatRoutes(page);
  await content.getByText('return a + b;').click();
  await page.keyboard.press('End');
  await page.keyboard.type(';');
  await expect(page.locator('.cd-pane .cm-line').nth(1)).toHaveText('  return a + b;;');
});

test('a CRLF file is saved with CRLF, and the status bar converts it', async ({ page }) => {
  const path = 'server/src/session/compaction.ts';
  const puts: string[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      if (r.request().method() === 'PUT') {
        puts.push(r.request().postData() ?? '');
        return r.fulfill({ json: { mtime: 2 } });
      }
      const disk = puts.at(-1) ?? 'export const a = 1;\r\nexport const b = 2;\r\n';
      return r.fulfill({ json: { content: disk, mtime: puts.length + 1 } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator(`[data-path="${path}"]`).click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('b = 2');
  const bar = page.locator('footer.statusbar');
  await expect(bar.getByRole('button', { name: 'CRLF' })).toBeVisible();

  await content.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('// c');
  await page.keyboard.press('Meta+s');
  await expect.poll(() => puts).toEqual(['export const a = 1;\r\nexport const b = 2;\r\n// c']);

  await bar.getByRole('button', { name: 'CRLF' }).click();
  await page.getByRole('option', { name: 'LF', exact: true }).click();
  const row = page.locator('.ex-editors [data-path="server/src/session/compaction.ts"]');
  await expect(row.getByRole('img', { name: 'Unsaved changes' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'LF', exact: true })).toBeVisible();
  await page.keyboard.press('Meta+s');
  await expect.poll(() => puts[1]).toBe('export const a = 1;\nexport const b = 2;\n// c');
});

test('a Windows-1252 file keeps its encoding, and the status bar reopens or saves with another', async ({ page }) => {
  const path = 'server/src/session/compaction.ts';
  const puts: { body: string; encoding: string | null }[] = [];
  const reads: (string | null)[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const encoding = new URL(r.request().url()).searchParams.get('encoding');
      if (r.request().method() === 'PUT') {
        puts.push({ body: r.request().postData() ?? '', encoding });
        return r.fulfill({ json: { mtime: 2 } });
      }
      reads.push(encoding);
      const content = encoding === 'iso88591' ? 'café \u0080\n' : 'café €\n';
      return r.fulfill({ json: { content, encoding: encoding ?? puts.at(-1)?.encoding ?? 'windows1252', mtime: 1 } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator(`[data-path="${path}"]`).click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('café €');
  const bar = page.locator('footer.statusbar');
  await expect(bar.getByRole('button', { name: 'Windows 1252' })).toBeVisible();

  await content.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('x');
  await page.keyboard.press('Meta+s');
  await expect.poll(() => puts).toEqual([{ body: 'café €\nx', encoding: 'windows1252' }]);

  await bar.getByRole('button', { name: 'Windows 1252' }).click();
  await page.getByRole('option', { name: 'Save with Encoding' }).click();
  await page.getByRole('option', { name: 'UTF-8 with BOM' }).click();
  const row = page.locator(`.ex-editors [data-path="${path}"]`);
  await expect(row.getByRole('img', { name: 'Unsaved changes' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'UTF-8 with BOM' })).toBeVisible();
  await page.keyboard.press('Meta+s');
  await expect.poll(() => puts[1]?.encoding).toBe('utf8bom');

  await bar.getByRole('button', { name: 'UTF-8 with BOM' }).click();
  await page.getByRole('option', { name: 'Reopen with Encoding' }).click();
  await page.getByRole('option', { name: 'ISO 8859-1' }).click();
  await expect.poll(() => reads.at(-1)).toBe('iso88591');
  await expect(bar.getByRole('button', { name: 'ISO 8859-1' })).toBeVisible();
});

test('a charset = latin1 project saves a new file as Windows 1252, a BOM file keeps its encoding', async ({ page }) => {
  await page.route(
    (u) => u.pathname === '/api/editor-config',
    (r) =>
      r.fulfill({ json: { editorconfig: [{ dir: '', text: 'root = true\n[*]\ncharset = latin1\n' }], settings: {} } }),
  );
  const puts: { path: string | null; body: string; encoding: string | null }[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const q = new URL(r.request().url()).searchParams;
      if (r.request().method() === 'PUT') {
        puts.push({ path: q.get('path'), body: r.request().postData() ?? '', encoding: q.get('encoding') });
        return r.fulfill({ json: { mtime: 2 } });
      }
      const bom = q.get('path')?.endsWith('chatMentions.ts');
      return r.fulfill({ json: { content: bom ? 'a\n' : '', encoding: bom ? 'utf8bom' : 'utf8', mtime: 1 } });
    },
  );
  await openExplorer(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  await tree.locator('[data-path="server/src/session/compaction.ts"]').click();
  const bar = page.locator('footer.statusbar');
  const item = bar.getByRole('button', { name: 'Windows 1252' });
  await expect(item).toBeVisible();
  await item.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Select Encoding (from .editorconfig)');
  const content = page.locator('.cd-pane .cm-content');
  await content.click();
  await page.keyboard.type('café');
  await page.keyboard.press('Meta+s');
  await expect
    .poll(() => puts)
    .toEqual([{ path: 'server/src/session/compaction.ts', body: 'café', encoding: 'windows1252' }]);

  await tree.locator('[data-path="server/src/session/chatMentions.ts"]').click();
  await expect(bar.getByRole('button', { name: 'UTF-8 with BOM' })).toBeVisible();
});
