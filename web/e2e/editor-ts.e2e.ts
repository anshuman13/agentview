import { expect, test } from './test';
import { editorFiles, openExplorer, tree } from './screens';
import { TS_PROJECT } from '../../scripts/stub/fixtures/tsProject';
import { PY_PROJECT } from '../../scripts/stub/fixtures/pyProject';
import { existsSync } from 'node:fs';

// The Editor tab (docs/features/editor.md): TypeScript and Biome language features and code navigation.

test('TypeScript: hover card, error squiggle, F12 to another file and Shift+Alt+F12 references', async ({
  page,
}, info) => {
  const code = 'export const limit = 10;\nexport const total: string = limit;\n';
  const ops: string[] = [];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({
        json: {
          content: path.endsWith('compaction.ts') ? code : editorFiles[path],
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
  await page.mouse.move(0, 0);
  await expect(card).toHaveCount(0);

  // ⌘K ⌘I shows the same card at the caret; Escape closes it.
  await content.getByText('limit', { exact: true }).last().click();
  await page.mouse.move(0, 0);
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.press('ControlOrMeta+i');
  await expect(card).toContainText('const limit: 10');
  const caret = await pane.locator('.cm-activeLine').boundingBox();
  const box = await card.boundingBox();
  // Line 2 has no room above inside the editor, so the card opens below the caret line.
  expect(Math.abs((box?.y ?? 0) - (caret?.y ?? 0) - (caret?.height ?? 0))).toBeLessThan(12);
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  await content.getByText('limit', { exact: true }).first().click();
  await page.keyboard.press('Shift+Alt+F12');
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
      const content = path.endsWith('compaction.ts') ? code : path.endsWith('turns.ts') ? other : editorFiles[path];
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
  await expect
    .poll(() => puts)
    .toEqual([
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

test('TypeScript: Ctrl+Shift+R extracts a constant and opens the rename input', async ({ page }, info) => {
  const code = 'export const total = limit * 10;\n';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  const asked: { op: string; pos?: number; end?: number; refactor?: { action: string } }[] = [];
  const pick = {
    refactor: 'Extract Symbol',
    action: 'constant_scope_0',
    description: 'Extract to constant in module scope',
  };
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const body = r.request().postDataJSON() as (typeof asked)[number];
      asked.push(body);
      const path = 'server/src/session/compaction.ts';
      if (body.op === 'refactors') return r.fulfill({ json: { refactors: [pick] } });
      if (body.op === 'refactorEdits')
        return r.fulfill({
          json: {
            refactorEdits: {
              files: [
                {
                  path,
                  edits: [
                    { line: 1, col: 1, endLine: 1, endCol: 1, insert: 'const newLocal = 10;\n' },
                    { line: 1, col: 30, endLine: 1, endCol: 32, insert: 'newLocal' },
                  ],
                },
              ],
              created: [],
              renameAt: { path, line: 2, col: 30 },
            },
          },
        });
      return r.fulfill({ json: { error: 'stub' } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('limit * 10');

  await content.getByText('limit', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Control+Shift+KeyR');
  const list = page.getByRole('dialog', { name: 'Refactor' });
  await expect(list.getByRole('option')).toHaveText([pick.description]);
  await page.screenshot({ path: info.outputPath('editor-ts-refactor.png') });
  await page.keyboard.press('Enter');
  await expect(content).toContainText('const newLocal = 10;export const total = limit * newLocal;');
  const input = page.getByRole('textbox', { name: 'Rename Symbol' });
  await expect(input).toHaveValue('newLocal');
  const sent = asked.find((a) => a.op === 'refactorEdits');
  expect(sent?.refactor?.action).toBe('constant_scope_0');
  expect((sent?.end ?? 0) - (sent?.pos ?? 0)).toBe(2);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(content).toContainText('limit * 10');
});

test('live tsserver: Cmd+K Cmd+I hover, Move to a new file opens it dirty and imports it', async ({ page }, info) => {
  test.setTimeout(60_000);
  await page.context().addCookies([{ name: 'av-ts', value: '1', domain: 'localhost', path: '/' }]);
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({ json: { content: TS_PROJECT[path] ?? '', mtime: 1 } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const pane = page.locator('.cd-pane');
  const content = pane.locator('.cm-content');
  await expect(content).toContainText('double(limit)');

  await content.getByText('limit', { exact: true }).last().click();
  await page.mouse.move(0, 0);
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.press('ControlOrMeta+i');
  const card = pane.locator('.cd-ts-hover');
  await expect(card).toContainText('const limit: 10', { timeout: 20_000 });
  await expect(card).toContainText('How many turns a chat keeps.');
  await pane.screenshot({ path: info.outputPath('editor-ts-live-hover.png') });
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  await content.locator('.cm-line').nth(3).click();
  await page.keyboard.press('Home');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Control+Shift+KeyR');
  const list = page.getByRole('dialog', { name: 'Refactor' });
  const move = list.getByRole('option', { name: 'Move to a new file' });
  await expect(move).toBeVisible({ timeout: 20_000 });
  await list.evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished)));
  await expect(page.locator('.cd-addchat')).toBeHidden();
  await page.screenshot({ path: info.outputPath('editor-ts-live-refactor.png') });
  await move.click();
  const tab = page.getByRole('tab', { name: /^double\.ts/ });
  await expect(tab.locator('.ui-tab-close.dirty')).toBeVisible();
  await expect(content).toContainText('function double(n: number)');
  await page.getByRole('tab', { name: /^compaction\.ts/ }).click();
  await expect(content).toContainText('import { double } from "./double";');
  await expect(content).not.toContainText('return n * 2');
});

test('live tsserver: pasting copied names into another file adds their imports, Cmd+Z undoes both', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.context().addCookies([{ name: 'av-ts', value: '1', domain: 'localhost', path: '/' }]);
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({ json: { content: TS_PROJECT[path] ?? '', mtime: 1 } });
    },
  );
  await openExplorer(page);
  const files = page.getByRole('tree', { name: 'Files' });
  await files.locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('double(limit)');
  await content.locator('.cm-line', { hasText: 'export const turns' }).click();
  await page.keyboard.press('End');
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowLeft');
  const copied = await content.evaluate((el) => {
    const data = new DataTransfer();
    el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData('text/plain');
  });
  expect(copied).toBe('limit, twice');

  // Open editors gains the tab after its double-click delay and moves the tree down a row.
  await expect(page.locator('.ex-editors [data-path="server/src/session/compaction.ts"]')).toBeVisible();
  await files.locator('[data-path="server/src/session/chatMentions.ts"]').click();
  await expect(content).toContainText('mentions: number[] = []');
  await content.locator('.cm-line').first().click();
  await page.keyboard.press('End');
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowLeft');
  await content.evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, copied);
  await expect(content).toContainText('import { limit, twice } from "./compaction";', { timeout: 20_000 });
  await expect(content).toContainText('mentions: number[] = [limit, twice];');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(content).not.toContainText('import');
  await expect(content).toContainText('mentions: number[] = [];');
});

test('live tsserver: Quick Fix offers fix all in file, Add All Missing Imports adds two at once', async ({ page }) => {
  test.setTimeout(60_000);
  await page.context().addCookies([{ name: 'av-ts', value: '1', domain: 'localhost', path: '/' }]);
  const code = 'export const mentions: number[] = [limit, twice];\n';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/chatMentions.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('[limit, twice]');

  await content.getByText('limit', { exact: true }).click();
  await page.keyboard.press('ControlOrMeta+.');
  const pick = page.getByRole('dialog', { name: 'Quick Fix' });
  await expect(pick.getByRole('option', { name: /\(fix all in file\)$/ })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Escape');

  await page.keyboard.press('Meta+Shift+p');
  await page.keyboard.type('Add All Missing Imports');
  await expect(page.locator('.palette')).toContainText('TypeScript: Add All Missing Imports');
  await page.keyboard.press('Enter');
  await expect(content).toContainText('import { limit, twice } from "./compaction";', { timeout: 20_000 });
  await page.keyboard.press('ControlOrMeta+z');
  await expect(content).not.toContainText('import');
  await expect(content).toContainText('[limit, twice]');
});

test('live tsserver: reference CodeLens counts uses above symbols and a click lists them, in both themes', async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  await page.context().addCookies([{ name: 'av-ts', value: '1', domain: 'localhost', path: '/' }]);
  await page.addInitScript(() => localStorage.setItem('agentview.referencesCodeLens', 'true'));
  const path = 'server/src/session/compaction.ts';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: TS_PROJECT[path], mtime: 1 } }),
  );
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await openExplorer(page);
    await page.getByRole('tree', { name: 'Files' }).locator(`[data-path="${path}"]`).click();
    const lenses = page.locator('.cd-pane .cd-lens');
    await expect(lenses).toHaveText(['2 references', '1 reference', '1 reference', '0 references'], {
      timeout: 20_000,
    });
    await expect(lenses.last().locator('.cd-lens-empty')).toHaveCount(1);
    await page.locator('.cd-pane .cm-editor').screenshot({ path: info.outputPath(`editor-codelens-${scheme}.png`) });
    if (scheme === 'light') break;
    await lenses.first().getByText('2 references').click();
    const refs = page.getByRole('region', { name: 'References' });
    await expect(refs.getByRole('listitem')).toHaveCount(2);
    await expect(refs).toContainText('double(limit)');
    await page.reload();
  }
});

test('live tsserver: implementations CodeLens counts classes, a click lists them, and unsaved classes count', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.context().addCookies([{ name: 'av-ts', value: '1', domain: 'localhost', path: '/' }]);
  await page.addInitScript(() => localStorage.setItem('agentview.implementationsCodeLens', 'true'));
  const path = 'server/src/session/shapes.ts';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: TS_PROJECT[path], mtime: 1 } }),
  );
  const session = tree['server/src/session'] as unknown[];
  await openExplorer(page, {
    ...tree,
    'server/src/session': [...session, { name: 'shapes.ts', dir: false, hidden: false }],
  });
  await page.getByRole('tree', { name: 'Files' }).locator(`[data-path="${path}"]`).click();
  const lenses = page.locator('.cd-pane .cd-lens');
  await expect(lenses).toHaveText(['2 implementations', '1 implementation', '1 implementation'], {
    timeout: 20_000,
  });
  await lenses.first().getByText('2 implementations').click();
  const refs = page.getByRole('region', { name: 'References' });
  await expect(refs.getByRole('listitem')).toHaveCount(2);
  await expect(refs).toContainText('shapes.ts:5');
  await expect(refs).toContainText('shapes.ts:11');

  const content = page.locator('.cd-pane .cm-content');
  await content.locator('.cm-line').last().click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\nexport class Triangle implements Shape {\n  area() {\n    return 2;\n  }\n}\n');
  await expect(lenses.first()).toHaveText('3 implementations', { timeout: 20_000 });
});

test('Biome lint diagnostics show a squiggle and Cmd+. applies the safe fixes or disables the rule', async ({
  page,
}, info) => {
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
              url: 'https://biomejs.dev/linter/rules/use-const',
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
  await page.keyboard.press('ControlOrMeta+z');
  await expect(content).toContainText('let total = 1;');

  let asked: unknown;
  await page.route(
    (u) => u.pathname === '/api/lint-rule',
    (r) => {
      asked = r.request().postDataJSON();
      return r.fulfill({ json: { fixed: `// biome-ignore lint/style/useConst: \n${code}`, caret: 37 } });
    },
  );
  await content.locator('.cm-lintRange-warning').click();
  await page.keyboard.press('ControlOrMeta+.');
  await expect(pick.getByRole('option')).toHaveText([
    'Fix all Biome safe fixes',
    'Fix this useConst problem',
    'Disable useConst for this line',
    'Show documentation for useConst',
  ]);
  await pick.getByRole('option', { name: 'Disable useConst for this line' }).click();
  await expect(content.locator('.cm-line').first()).toHaveText('// biome-ignore lint/style/useConst: ');
  expect(asked).toMatchObject({ action: 'disable', diagnostic: { rule: 'lint/style/useConst' } });
  await page.keyboard.type('counter');
  await expect(content.locator('.cm-line').first()).toHaveText('// biome-ignore lint/style/useConst: counter');
  await expect(page.getByRole('tab', { name: /^compaction\.ts/ }).locator('.ui-tab-close.dirty')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(content.locator('.cm-line').first()).toHaveText('// biome-ignore lint/style/useConst: ');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(content).not.toContainText('biome-ignore');
});

test('ESLint diagnostics show a squiggle with the rule and Fix all ESLint safe fixes', async ({ page }) => {
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: 'let total = 1;\nexport { total };\n', mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => r.fulfill({ json: { error: 'stub' } }),
  );
  const diagnostic = { line: 1, col: 5, endLine: 1, endCol: 10, severity: 'warning', fixable: true, tool: 'eslint' };
  await page.route(
    (u) => u.pathname === '/api/lint',
    (r) =>
      r.fulfill({
        json: {
          diagnostics: [{ ...diagnostic, message: "'total' is never reassigned.", rule: 'prefer-const' }],
          fixed: 'const total = 1;\nexport { total };\n',
        },
      }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content.locator('.cm-lintRange-warning')).toHaveText('total');
  await content.locator('.cm-lintRange-warning').hover();
  await expect(page.locator('.cm-tooltip-lint')).toContainText('eslint prefer-const');
  await content.getByText('total', { exact: true }).first().click();
  await page.keyboard.press('ControlOrMeta+.');
  await expect(page.getByRole('dialog', { name: 'Quick Fix' }).getByRole('option')).toHaveText([
    'Fix all ESLint safe fixes',
    'Fix this prefer-const problem',
    'Disable prefer-const for this line',
  ]);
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
  await expect(content).toBeFocused();
  await page.keyboard.press('End');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
  // The caret sits right after "total" before highlights are asked for it.
  await expect(page.locator('footer.statusbar').getByRole('button', { name: /^Ln 2, Col 25/ })).toBeVisible();
  await expect(content.locator('.cd-symbol-write')).toHaveText('total');
  await expect(content.locator('.cd-symbol-read')).toHaveText('total');

  await page.keyboard.press('Alt+F12');
  const peek = page.locator('.cd-peek-definition');
  await expect(peek).toContainText(`${path}:1`);
  await expect(peek.locator('.cd-peek-hit')).toHaveText('const total = 1;');
  await page.screenshot({ path: info.outputPath('editor-peek-definition.png') });
  await page.keyboard.press('Escape');
  await expect(peek).toBeHidden();
});

test('Peek References: Shift+F12 lists the locations, edits mark the file dirty, Enter opens in both themes', async ({
  page,
}, info) => {
  const files: Record<string, string> = {
    'server/src/session/compaction.ts': "import { limit } from './chatMentions';\nexport const total = limit + 1;\n",
    'server/src/session/chatMentions.ts': 'export const limit = 10;\nexport const twice = limit * 2;\n',
  };
  const mentions = 'server/src/session/chatMentions.ts';
  const span = (path: string, line: number, col: number, text: string) => ({
    path,
    line,
    col,
    endLine: line,
    endCol: col + 5,
    text,
  });
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({ json: { content: files[path], mtime: 1 } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const body = r.request().postDataJSON() as { op: string };
      if (body.op !== 'references') return r.fulfill({ json: { error: 'stub' } });
      return r.fulfill({
        json: {
          spans: [
            span(mentions, 1, 14, 'export const limit = 10;'),
            span(mentions, 2, 21, 'export const twice = limit * 2;'),
            span('server/src/session/compaction.ts', 2, 21, 'export const total = limit + 1;'),
          ],
        },
      });
    },
  );
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await openExplorer(page);
    await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
    const content = page.locator('.cd-pane .cm-content').first();
    await content.getByText('export const total = limit + 1;').click();
    await page.keyboard.press('End');
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Shift+F12');
    const peek = page.locator('.cd-peek-references');
    await expect(peek.locator('.cd-peek-bar')).toContainText("'limit': 3 references in 2 files");
    const rows = peek.getByRole('treeitem');
    await expect(rows).toHaveCount(3);
    const editor = peek.locator('.cd-peek-editor .cm-content');
    await expect(peek.locator('.cd-peek-hit')).toHaveText('export const limit = 10;');
    await page.screenshot({ path: info.outputPath(`editor-peek-references-${scheme}.png`) });

    // A click shows the location; an edit in the peek goes to that file's buffer and its new tab is dirty.
    await rows.nth(1).click();
    await expect(peek.locator('.cd-peek-hit')).toContainText('export const twice = limit * 2;');
    await editor.getByText('export const twice = limit * 2;').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' // peeked');
    await expect(editor).toContainText('limit * 2; // peeked');
    const tab = page.getByRole('tab', { name: /^chatMentions\.ts/ });
    await expect(tab.locator('.ui-tab-close.dirty')).toBeVisible();

    // Escape in the peek's editor closes it; Enter on a row opens the location.
    await page.keyboard.press('Escape');
    await expect(peek).toBeHidden();
    await page.keyboard.press('Shift+F12');
    await rows.nth(1).focus();
    await page.keyboard.press('Enter');
    await expect(peek).toBeHidden();
    await expect(page.locator('.cd-pane .cm-activeLine')).toContainText('limit * 2; // peeked');
    await page.reload();
  }
});

test('Go Back: F12 into another file, Ctrl+- returns to the call site, Ctrl+Shift+- goes forward', async ({ page }) => {
  const code = 'import { mentions } from "./chatMentions";\nexport const count = mentions.length;\n';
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
  await tree.locator('[data-path="server/src/session/chatMentions.ts"]').dispatchEvent('dblclick');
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

test('a JSON parse error shows in Problems, JSONC extras in tsconfig do not', async ({ page }, info) => {
  const texts: Record<string, string> = {
    'package.json': '{\n  "name": "x",\n  // no comments here\n}\n',
    'server/tsconfig.json': '{\n  // comments are fine\n  "compilerOptions": { "strict": true, },\n}\n',
  };
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) =>
      r.fulfill({
        json: { content: texts[new URL(r.request().url()).searchParams.get('path') ?? ''] ?? '', mtime: 1 },
      }),
  );
  await page.route(
    (u) => u.pathname === '/api/lint',
    (r) => r.fulfill({ json: { diagnostics: [] } }),
  );
  await openExplorer(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  await tree.locator('[data-path="server/tsconfig.json"]').dispatchEvent('dblclick');
  await tree.locator('[data-path="package.json"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('no comments here');
  await expect(page.locator('.cd-pane .cm-lint-marker-error')).toHaveCount(1);

  await content.click();
  await page.keyboard.press('ControlOrMeta+Shift+M');
  const panel = page.getByRole('region', { name: 'Problems' });
  await expect(panel.getByRole('status')).toHaveText('1 problem in 1 file');
  await expect(panel.getByRole('treeitem').nth(0)).toContainText('package.json');
  await expect(panel.getByRole('treeitem').nth(1)).toContainText('json');
  await page.screenshot({ path: info.outputPath('editor-json-problems.png') });
});

test('Outline lists the file symbols, follows the caret and jumps on click in both themes', async ({ page }, info) => {
  const code = 'export class Cart {\n  size = 1;\n  add() {}\n}\n\nexport function total() {}\n';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const body = r.request().postDataJSON() as { op: string };
      if (body.op !== 'navtree') return r.fulfill({ json: { error: 'stub' } });
      return r.fulfill({
        json: {
          symbols: [
            { name: 'Cart', kind: 'class', line: 1, col: 14, depth: 0, endLine: 4, endCol: 2 },
            { name: 'size', kind: 'property', line: 2, col: 3, depth: 1, endLine: 2, endCol: 12 },
            { name: 'add', kind: 'method', line: 3, col: 3, depth: 1, endLine: 3, endCol: 11 },
            { name: 'total', kind: 'function', line: 6, col: 17, depth: 0, endLine: 6, endCol: 27 },
          ],
        },
      });
    },
  );
  await page.addInitScript(() => localStorage.setItem('explorer.outline', 'true'));
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await openExplorer(page);
    await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
    const outline = page.locator('.ex-outline-list');
    const rows = outline.locator('.lr');
    await expect(rows).toHaveText(['Cart', 'size', 'add', 'total']);

    await rows.filter({ hasText: 'total' }).click();
    await expect(page.locator('.cd-pane .cm-activeLine')).toContainText('function total');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(outline.locator('.lr.selected')).toHaveText('add');
    await page.screenshot({ path: info.outputPath(`editor-outline-${scheme}.png`) });
    await page.reload();
  }
});

test('Inlay hints draw parameter names and inferred types in both themes', async ({ page }, info) => {
  const code = 'function add(a: number, b: number) {\n  return a + b;\n}\n\nexport const sum = add(1, 2);\n';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const body = r.request().postDataJSON() as { op: string };
      if (body.op !== 'inlayHints') return r.fulfill({ json: { error: 'stub' } });
      return r.fulfill({
        json: {
          hints: [
            { pos: code.indexOf(' {'), text: ': number', kind: 'type', before: true },
            { pos: code.indexOf(' = add'), text: ': number', kind: 'type', before: true },
            { pos: code.indexOf('1,'), text: 'a:', kind: 'parameter', after: true },
            { pos: code.indexOf('2)'), text: 'b:', kind: 'parameter', after: true },
          ],
        },
      });
    },
  );
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await openExplorer(page);
    await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
    await expect(page.locator('.cd-pane .cd-inlay')).toHaveText([': number', ': number', 'a:', 'b:']);
    await expect(page.locator('.cd-pane .cm-line').nth(4)).toHaveText('export const sum: number = add(a:1, b:2);');
    await page.locator('.cd-pane .cm-editor').screenshot({ path: info.outputPath(`editor-inlay-${scheme}.png`) });
    await page.reload();
  }
});

test('Semantic highlighting marks a parameter and a type reference in both themes', async ({ page }, info) => {
  const code = 'interface Box {\n  size: number;\n}\n\nexport function area(box: Box) {\n  return box.size;\n}\n';
  const at = (word: string, from = 0) => code.indexOf(word, from);
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const body = r.request().postDataJSON() as { op: string };
      if (body.op !== 'semanticTokens') return r.fulfill({ json: { error: 'stub' } });
      const data = [
        [at('Box'), 3, 2, 1],
        [at('size'), 4, 9, 1],
        [at('area'), 4, 10, 1],
        [at('box'), 3, 6, 1],
        [at('Box', at('box')), 3, 2, 0],
        [at('box', at('return')), 3, 6, 0],
        [at('size', at('return')), 4, 9, 0],
      ].flat();
      return r.fulfill({
        json: {
          semantic: {
            types: ['class', 'enum', 'interface', 'namespace', 'typeParameter', 'type', 'parameter', 'variable'].concat(
              ['enumMember', 'property', 'function', 'member'],
            ),
            modifiers: ['declaration', 'static', 'async', 'readonly', 'defaultLibrary', 'local'],
            data,
          },
        },
      });
    },
  );
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await openExplorer(page);
    await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
    const params = page.locator('.cd-pane .cm-sem-parameter');
    await expect(params).toHaveText(['box', 'box']);
    await expect(params.first()).toHaveClass(/cm-sem-declaration/);
    await expect(page.locator('.cd-pane .cm-sem-interface')).toHaveText(['Box', 'Box']);
    await expect(page.locator('.cd-pane .cm-line').nth(4).locator('.cm-sem-interface')).not.toHaveClass(
      /cm-sem-declaration/,
    );
    await expect(page.locator('.cd-pane .cm-sem-function')).toHaveText('area');
    await page.locator('.cd-pane .cm-editor').screenshot({ path: info.outputPath(`editor-semantic-${scheme}.png`) });
    await page.reload();
  }
});

test('Snippets: log expands with Tab through its stops, project snippets are listed', async ({ page }, info) => {
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: 'export const sum = 1;\n', mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => r.fulfill({ json: { completions: [] } }),
  );
  await page.route(
    (u) => u.pathname === '/api/snippets',
    (r) =>
      r.fulfill({
        json: {
          snippets: [{ name: 'Log value', prefix: ['logv'], body: 'console.log("$1", $1);', scope: ['typescript'] }],
        },
      }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const pane = page.locator('.cd-pane');
  const content = pane.locator('.cm-content');
  await expect(content).toContainText('sum = 1');

  await content.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('log');
  const options = pane.locator('.cm-tooltip-autocomplete').getByRole('option');
  await expect(options.filter({ hasText: /^logv/ })).toHaveCount(1);
  await pane.screenshot({ path: info.outputPath('editor-snippets.png') });
  await options.filter({ hasText: /^logLog to the console/ }).click();
  await page.keyboard.type('sum');
  await page.keyboard.press('Tab');
  await page.keyboard.type(' // done');
  await expect(content.locator('.cm-line').last()).toHaveText('console.log(sum); // done');
});

test('Linked editing renames the closing tag of a JSX div, Cmd+Z undoes both', async ({ page }, info) => {
  const code = 'export const Box = () => <div>hi</div>;\n';
  const path = 'server/src/session/Box.tsx';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const body = r.request().postDataJSON() as { op: string; text: string; pos: number };
      if (body.op !== 'linkedEditing') return r.fulfill({ json: { error: 'stub' } });
      const tags = [...body.text.matchAll(/<\/?(\w*)/g)].map((m) => ({
        from: (m.index ?? 0) + m[0].length - m[1].length,
        to: (m.index ?? 0) + m[0].length,
      }));
      const near = tags.some((t) => t.from <= body.pos && body.pos <= t.to);
      return r.fulfill({ json: { ranges: near ? tags : [] } });
    },
  );
  const session = [...(tree['server/src/session'] ?? []), { name: 'Box.tsx', dir: false, hidden: false }];
  await openExplorer(page, { ...tree, 'server/src/session': session });
  await page.getByRole('tree', { name: 'Files' }).locator(`[data-path="${path}"]`).click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('<div>hi</div>');
  await content.getByText('export const Box').click();
  await page.keyboard.press('Home');
  const caret = code.indexOf('div>') + 3;
  const linked = page.waitForResponse(
    (r) =>
      r.url().includes('/api/ts') &&
      r.request().postDataJSON().op === 'linkedEditing' &&
      r.request().postDataJSON().pos === caret,
  );
  for (let i = 0; i < caret; i++) await page.keyboard.press('ArrowRight');
  await (await linked).finished();
  for (const _ of [0, 1, 2]) await page.keyboard.press('Backspace');
  await expect(content).toContainText('<>hi</>;');
  await page.keyboard.type('section');
  await expect(content).toContainText('<section>hi</section>;');
  await page.screenshot({ path: info.outputPath('editor-linked-editing.png') });
  // The deletes and the typing join one history event, which undoes both tags together.
  await page.keyboard.press('Meta+z');
  await expect(content).toContainText('<div>hi</div>;');
});

test('Emmet: the suggestion previews ul>li.item$*2 in JSX, Tab expands it with className', async ({ page }, info) => {
  const code = 'export const Box = () => (\n  <div>\n    \n  </div>\n);\n';
  const path = 'server/src/session/Box.tsx';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => r.fulfill({ json: { completions: [] } }),
  );
  const session = [...(tree['server/src/session'] ?? []), { name: 'Box.tsx', dir: false, hidden: false }];
  await openExplorer(page, { ...tree, 'server/src/session': session });
  await page.getByRole('tree', { name: 'Files' }).locator(`[data-path="${path}"]`).click();
  const pane = page.locator('.cd-pane');
  const content = pane.locator('.cm-content');
  await expect(content).toContainText('<div>');
  await content.locator('.cm-line').nth(2).click();
  await page.keyboard.press('End');
  await page.keyboard.type('ul>li.item$*2');
  const option = pane.locator('.cm-tooltip-autocomplete').getByRole('option', { name: /Emmet Abbreviation/ });
  await expect(option).toHaveCount(1);
  await expect(pane.locator('.cm-emmet-preview')).toContainText('<li className="item2"></li>');
  await pane.screenshot({ path: info.outputPath('editor-emmet.png') });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await page.keyboard.type('one');
  await expect(content.locator('.cm-line').nth(3)).toHaveText('      <li className="item1">one</li>');
  await expect(content.locator('.cm-line').nth(2)).toHaveText('    <ul>');
});

test('Call hierarchy: Shift+Alt+H lists callers two levels deep, Calls switches, a click opens the call site', async ({
  page,
}, info) => {
  const code = 'export function limit() {\n  return 10;\n}\nexport function total() {\n  return limit() * 2;\n}\n';
  const file = 'server/src/session/compaction.ts';
  const other = 'server/src/session/chatMentions.ts';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({ json: { content: path === file ? code : editorFiles[path], mtime: 1 } });
    },
  );
  const call = (name: string, path: string, line: number, count: number, site = { path, line, col: 10 }) => ({
    name,
    kind: 'function',
    path,
    line,
    col: 17,
    count,
    site,
  });
  const callers: Record<number, unknown[]> = {
    1: [call('total', file, 4, 1, { path: file, line: 5, col: 10 })],
    4: [call('mentions', other, 1, 2)],
  };
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const body = r.request().postDataJSON() as { op: string; item?: { line: number } };
      if (body.op === 'callHierarchy') return r.fulfill({ json: { calls: [call('limit', file, 1, 0)] } });
      if (body.op === 'callsIncoming') return r.fulfill({ json: { calls: callers[body.item?.line ?? 0] ?? [] } });
      if (body.op === 'callsOutgoing') return r.fulfill({ json: { calls: [] } });
      return r.fulfill({ json: { error: 'stub' } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator(`[data-path="${file}"]`).click();
  const content = page.locator('.cd-pane .cm-content');
  await content.getByText('export function limit').click();
  await page.keyboard.press('Shift+Alt+h');

  const panel = page.getByRole('region', { name: 'Call Hierarchy' });
  await expect(panel).toContainText("Callers of 'limit'");
  const rows = panel.getByRole('treeitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('total');
  await expect(rows.nth(1)).toContainText('1 call');
  await panel.getByRole('radio', { name: 'Calls' }).click();
  await expect(panel).toContainText("Calls from 'limit'");
  await expect(rows).toHaveCount(1);
  await panel.getByRole('radio', { name: 'Callers' }).click();
  await expect(rows).toHaveCount(2);

  await rows.nth(1).locator('.lr-twistie').click();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2)).toContainText('mentions');
  await expect(rows.nth(2)).toContainText('2 calls');
  await page.screenshot({ path: info.outputPath('editor-call-hierarchy.png') });
  await rows.nth(2).click();
  await expect(content).toContainText('mentions = []');
});

test('Problems Whole project lists an unopened file and opens it on click', async ({ page }) => {
  const other = 'server/src/session/chatMentions.ts';
  const texts: Record<string, string> = {
    'server/src/session/compaction.ts': 'export const limit = 10;\n',
    [other]: 'export const mentions: number = "x";\n',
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
    (r) => {
      const op = r.request().postDataJSON().op;
      if (op === 'diagnostics') return r.fulfill({ json: { diagnostics: [] } });
      if (op !== 'projectDiagnostics') return r.fulfill({ json: { error: 'stub' } });
      const problem = { path: other, line: 1, col: 14, endLine: 1, endCol: 23, code: 2322, severity: 'error' };
      return r.fulfill({ json: { problems: [{ ...problem, message: 'Type string is not assignable to number' }] } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/lint',
    (r) => r.fulfill({ json: { diagnostics: [] } }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('limit = 10');
  const count = page.getByRole('button', { name: /errors, .* warnings\. Show Problems/ });
  await expect(count).toHaveAccessibleName('0 errors, 0 warnings. Show Problems');

  await count.click();
  const panel = page.getByRole('region', { name: 'Problems' });
  await expect(panel.locator('.cd-refs-bar > .small')).toHaveText('No problems');
  await panel.getByRole('button', { name: 'Whole project' }).click();
  await expect(panel.locator('.cd-refs-bar > .small')).toHaveText('1 problem in 1 file');
  await expect(count).toHaveAccessibleName('1 errors, 0 warnings. Show Problems');
  await panel.getByRole('treeitem').filter({ hasText: 'not assignable' }).click();
  await expect(content).toContainText('mentions: number');

  await panel.getByRole('button', { name: 'Whole project' }).click();
  await expect(panel.locator('.cd-refs-bar > .small')).toHaveText('No problems');
});

test('Python: pyright hover card and error squiggle', async ({ page }, info) => {
  const code = 'def greet(name):\n    return nme\n';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const { op, path } = r.request().postDataJSON() as { op: string; path: string };
      expect(path).toBe('server/src/session/jobs.py');
      const replies: Record<string, unknown> = {
        diagnostics: {
          diagnostics: [
            {
              line: 2,
              col: 12,
              endLine: 2,
              endCol: 15,
              message: '"nme" is not defined',
              code: 0,
              rule: 'reportUndefinedVariable',
              severity: 'error',
            },
          ],
        },
        quickinfo: { info: { kind: '', text: '(function) def greet(name) -> None', docs: 'Says hello.' } },
      };
      return r.fulfill({ json: replies[op] ?? { spans: [] } });
    },
  );
  const session = tree['server/src/session'];
  await openExplorer(page, {
    ...tree,
    'server/src/session': [...session, { name: 'jobs.py', dir: false, hidden: false }],
  });
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/jobs.py"]').click();
  const pane = page.locator('.cd-pane');
  const content = pane.locator('.cm-content');
  await expect(content).toContainText('def greet');
  await expect(pane.locator('.cm-lintRange-error')).toHaveText('nme');
  await expect(page.locator('footer.statusbar').getByRole('button', { name: /^1 errors, 0 warnings/ })).toBeVisible();
  await content.getByText('greet', { exact: true }).hover();
  const card = pane.locator('.cd-ts-hover');
  await expect(card).toContainText('(function) def greet(name) -> None');
  await expect(card).toContainText('Says hello.');
  await pane.screenshot({ path: info.outputPath('editor-py-hover.png') });
});

test('Python: pyright completions and Outline', async ({ page }, info) => {
  const code = 'class Jobs:\n    def run(self):\n        pass\n\n';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    (r) => {
      const { op } = r.request().postDataJSON() as { op: string };
      const replies: Record<string, unknown> = {
        completions: {
          completions: [
            { name: 'Path', kind: 'class', sort: '12', module: 'pathlib', action: true, data: {} },
            { name: 'pass', kind: 'keyword', sort: '09' },
          ],
        },
        completionDetails: { details: { text: 'class Path()', docs: 'A path.', edits: [] } },
        navtree: {
          symbols: [
            { name: 'Jobs', kind: 'class', line: 1, col: 7, depth: 0, endLine: 3, endCol: 13 },
            { name: 'run', kind: 'method', line: 2, col: 9, depth: 1, endLine: 3, endCol: 13 },
          ],
        },
      };
      return r.fulfill({ json: replies[op] ?? { error: 'stub' } });
    },
  );
  await page.addInitScript(() => localStorage.setItem('explorer.outline', 'true'));
  const session = tree['server/src/session'];
  await openExplorer(page, {
    ...tree,
    'server/src/session': [...session, { name: 'jobs.py', dir: false, hidden: false }],
  });
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/jobs.py"]').click();
  await expect(page.locator('.ex-outline-list .lr')).toHaveText(['Jobs', 'run']);
  const pane = page.locator('.cd-pane');
  const content = pane.locator('.cm-content');
  await expect(content).toContainText('class Jobs');
  await content.click();
  await page.keyboard.press('Meta+End');
  await page.keyboard.type('Pa');
  const options = pane.locator('.cm-tooltip-autocomplete').getByRole('option');
  await expect(options).toHaveText(['Pathpathlib', 'pass']);
  await expect(pane.locator('.cm-completionInfo')).toContainText('class Path()');
  await page.screenshot({ path: info.outputPath('editor-py-completions.png') });
});

test('live pyright: hover, squiggle with its rule, F12, Shift+F12 peek, F2, completions and Outline', async ({
  page,
}, info) => {
  test.skip(!existsSync(process.env.E2E_PYRIGHT ?? ''), 'set E2E_PYRIGHT to a pyright-langserver binary');
  test.setTimeout(90_000);
  await page.context().addCookies([{ name: 'av-py', value: '1', domain: 'localhost', path: '/' }]);
  await page.addInitScript(() => localStorage.setItem('explorer.outline', 'true'));
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => {
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      return r.fulfill({ json: { content: PY_PROJECT[path] ?? '', mtime: 1 } });
    },
  );
  const session = tree['server/src/session'];
  await openExplorer(page, {
    ...tree,
    'server/src/session': [
      ...session,
      { name: 'jobs.py', dir: false, hidden: false },
      { name: 'util.py', dir: false, hidden: false },
    ],
  });
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/jobs.py"]').click();
  const pane = page.locator('.cd-pane');
  const content = pane.locator('.cm-content');
  await expect(content).toContainText('total = double(limit)');
  await expect(page.locator('.ex-outline-list .lr')).toHaveText(['limit', 'total', 'bad'], { timeout: 30_000 });

  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(pane.locator('.cm-lintRange-error')).toHaveText('"x"', { timeout: 30_000 });
    await content.getByText('double', { exact: true }).last().hover();
    const card = pane.locator('.cd-ts-hover');
    await expect(card).toContainText('def double(n: int) -> int', { timeout: 20_000 });
    await expect(card).toContainText('Doubles a number.');
    await pane.screenshot({ path: info.outputPath(`editor-py-live-hover-${scheme}.png`) });
    await page.mouse.move(0, 0);
    await expect(card).toHaveCount(0);
    await pane.locator('.cm-lintRange-error').hover();
    await expect(page.locator('.cm-tooltip-lint')).toContainText('is not assignable to declared type');
    await pane.screenshot({ path: info.outputPath(`editor-py-live-squiggle-${scheme}.png`) });
    await page.mouse.move(0, 0);
  }

  await content.click();
  await page.keyboard.press('ControlOrMeta+Shift+M');
  const problems = page.getByRole('region', { name: 'Problems' });
  await expect(problems.getByRole('treeitem').nth(1)).toContainText('reportAssignmentType');
  await page.keyboard.press('ControlOrMeta+Shift+M');

  await content.getByText('double', { exact: true }).last().click();
  await page.keyboard.press('Shift+F12');
  const peek = page.locator('.cd-peek-references');
  await expect(peek.locator('.cd-peek-bar')).toContainText("'double': 3 references in 2 files", { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await expect(peek).toBeHidden();

  await content.getByText('limit', { exact: true }).first().click();
  await page.keyboard.press('F2');
  const input = page.getByRole('textbox', { name: 'Rename Symbol' });
  await expect(input).toHaveValue('limit');
  await input.fill('cap');
  await page.keyboard.press('Enter');
  await expect(content).toContainText('total = double(cap)', { timeout: 20_000 });

  await content.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('dou');
  const options = pane.locator('.cm-tooltip-autocomplete').getByRole('option');
  await expect(options.first()).toHaveText('double', { timeout: 20_000 });
  await expect(pane.locator('.cm-completionInfo')).toContainText('def double(n: int) -> int');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await page.keyboard.type('triple_v');
  await expect(options.first()).toHaveText(/triple_value/, { timeout: 20_000 });
  await page.keyboard.press('Escape');

  await content.getByText('double', { exact: true }).last().click();
  await page.keyboard.press('Shift+Alt+h');
  const calls = page.getByRole('region', { name: 'Call Hierarchy' });
  await expect(calls).toContainText("Callers of 'double'", { timeout: 20_000 });
  await expect(calls.getByRole('treeitem').nth(1)).toContainText('1 call', { timeout: 20_000 });
  await page.screenshot({ path: info.outputPath('editor-py-live-calls.png') });

  await content.getByText('double', { exact: true }).first().click();
  await page.keyboard.press('F12');
  await expect(content).toContainText('return n * 2', { timeout: 20_000 });
  await expect(page.locator('.ex-outline-list .lr')).toHaveText(['double', 'n']);
});

test('live pyright: Quick Fix lists the server fixes for the diagnostic (basedpyright ignore comment)', async ({
  page,
}) => {
  const bin = process.env.E2E_PYRIGHT ?? '';
  test.skip(!existsSync(bin), 'set E2E_PYRIGHT to a pyright-langserver binary');
  test.setTimeout(60_000);
  await page.context().addCookies([{ name: 'av-py', value: '1', domain: 'localhost', path: '/' }]);
  const path = 'server/src/session/jobs.py';
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: PY_PROJECT[path], mtime: 1 } }),
  );
  await openExplorer(page, {
    ...tree,
    'server/src/session': [...tree['server/src/session'], { name: 'jobs.py', dir: false, hidden: false }],
  });
  await page.getByRole('tree', { name: 'Files' }).locator(`[data-path="${path}"]`).click();
  const pane = page.locator('.cd-pane');
  const bad = pane.locator('.cm-lintRange-error', { hasText: '"x"' });
  await expect(bad).toBeVisible({ timeout: 30_000 });
  await bad.click();
  await page.keyboard.press('ControlOrMeta+.');
  if (!bin.includes('basedpyright')) {
    // pyright answers codeAction with no quick fixes.
    await expect(page.getByText('No code actions available')).toBeVisible({ timeout: 20_000 });
    return;
  }
  const fix = page
    .getByRole('dialog', { name: 'Quick Fix' })
    .getByRole('option', { name: 'Add `# pyright: ignore[reportAssignmentType]`' });
  await fix.click({ timeout: 20_000 });
  await expect(pane.locator('.cm-content')).toContainText('bad: int = "x"  # pyright: ignore[reportAssignmentType]');
});

test('CSS custom properties: var(-- completion, F12 to several definitions and an undefined warning', async ({
  page,
}, info) => {
  const code = '.box {\n  color: var(--missing);\n  background: var(--b);\n}\n';
  const def = (selector: string, line: number, value: string) => ({
    path: 'web/src/styles/tokens.css',
    line,
    col: 3,
    endLine: line,
    endCol: 12,
    text: `--bg-main: ${value};`,
    name: '--bg-main',
    value,
    selector,
  });
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/lint',
    (r) => r.fulfill({ json: { diagnostics: [] } }),
  );
  await page.route(
    (u) => u.pathname === '/api/css-vars',
    (r) => r.fulfill({ json: { defs: [def(':root', 2, '#fff'), def("[data-theme='dark']", 9, '#000')], uses: [] } }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/styles.css"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content.locator('.cm-lintRange-warning')).toHaveText(['--missing', '--b']);

  await content.locator('.cm-lintRange-warning').nth(1).click();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('g');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('--bg-main');
  await page.locator('.cm-tooltip-autocomplete li', { hasText: '--bg-main' }).click();
  await expect(content).toContainText('background: var(--bg-main);');

  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('F12');
  const refs = page.getByRole('region', { name: 'References' });
  await expect(refs).toContainText("2 references to '--bg-main' in 1 file");
  await expect(refs.getByRole('listitem')).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('editor-css-vars.png') });
});

test('JSON schema: biome.json key completion with a description and an unknown-key squiggle', async ({
  page,
}, info) => {
  const code =
    '{\n  "$schema": "./node_modules/@biomejs/biome/configuration_schema.json",\n  "vcs": { "enabld": true }\n}\n';
  const schema = {
    type: 'object',
    additionalProperties: false,
    properties: { $schema: { type: 'string' }, vcs: { anyOf: [{ $ref: '#/$defs/Vcs' }, { type: 'null' }] } },
    $defs: {
      Vcs: {
        type: 'object',
        additionalProperties: false,
        properties: {
          enabled: { type: 'boolean', description: 'Enables version-control integration.' },
          clientKind: { enum: ['git'], description: 'Selects the version-control client.' },
        },
      },
    },
  };
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: code, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/lint',
    (r) => r.fulfill({ json: { diagnostics: [] } }),
  );
  await page.route(
    (u) => u.pathname === '/api/json-schema',
    (r) => r.fulfill({ json: { schema } }),
  );
  await openExplorer(page, { ...tree, '': [...tree[''], { name: 'biome.json', dir: false, hidden: false }] });
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="biome.json"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content.locator('.cm-lintRange-warning')).toHaveText('"enabld"');
  await content.locator('.cm-lintRange-warning').hover();
  await expect(page.locator('.cm-tooltip-lint')).toContainText('Property enabld is not allowed.');

  await content.locator('.cm-lintRange-warning').click();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type(', "cl');
  const list = page.locator('.cm-tooltip-autocomplete');
  await expect(list).toContainText('clientKind');
  await expect(page.locator('.cm-completionInfo')).toContainText('Selects the version-control client.');
  await list.getByRole('option', { name: /clientKind/ }).click();
  await expect(content).toContainText('"vcs": { "enabld": true, "clientKind": ');
  await page.keyboard.type('"g');
  await expect(list).toContainText('git');
  await list.getByRole('option', { name: /git/ }).click();
  await expect(content).toContainText('"clientKind": "git" }');
  await page.screenshot({ path: info.outputPath('editor-json-schema.png') });
});

test('TypeScript palette: Restart TS Server, Go to Source Definition and Find File References', async ({ page }) => {
  const code = "import { mentions } from './chatMentions';\nexport const limit = mentions.length;\n";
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
      const span = { path: 'server/src/session/chatMentions.ts', line: 1, col: 1, endLine: 1, endCol: 5 };
      const replies: Record<string, unknown> = {
        restart: { restarted: true },
        sourceDefinition: { spans: [span] },
        fileReferences: { spans: [{ ...span, text: "import { limit } from './compaction';" }] },
      };
      return r.fulfill({ json: replies[op] ?? { diagnostics: [] } });
    },
  );
  await openExplorer(page);
  const files = page.getByRole('tree', { name: 'Files' });
  await files.locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await expect(content).toContainText('mentions.length');
  const palette = async (name: string) => {
    await page.keyboard.press('Meta+Shift+p');
    await page.keyboard.type(name);
    await expect(page.locator('.palette')).toContainText(`TypeScript: ${name}`);
    await page.keyboard.press('Enter');
  };

  await content.click();
  await palette('Restart TS Server');
  await expect.poll(() => ops.slice(ops.indexOf('restart')).includes('diagnostics')).toBe(true);

  await content.getByText('mentions', { exact: true }).last().click();
  await palette('Go to Source Definition');
  await expect(content).toContainText('mentions = []');
  expect(ops).toContain('sourceDefinition');

  await files.locator('[data-path="server/src/session/compaction.ts"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Find File References' }).click();
  const refs = page.getByRole('region', { name: 'References' });
  await expect(refs).toContainText("1 references to 'compaction.ts' in 1 file");
  await expect(refs.getByRole('listitem')).toContainText("import { limit } from './compaction';");
});

test('Status bar language item spins while tsserver loads its project', async ({ page }, info) => {
  const { promise: held, resolve: answer } = Promise.withResolvers<void>();
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: 'export const n = 1;\n', mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/ts',
    async (r) => {
      await held;
      return r.fulfill({ json: { error: 'stub' } });
    },
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const bar = page.locator('footer.statusbar');
  const spinner = bar.getByRole('status', { name: 'Initializing JS/TS language features' });
  await expect(spinner).toBeVisible();
  await bar.screenshot({ path: info.outputPath('editor-ts-initializing.png') });
  answer();
  await expect(spinner).toHaveCount(0);
  await expect(bar.getByText('TypeScript', { exact: true })).toBeVisible();
});
