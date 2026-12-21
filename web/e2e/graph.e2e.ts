import { expect, type Page, test } from './test';
import { openExplorer, patchJson, screens, showPalette } from './screens';

// Source Control git flows on the stub: sync, conflicts, blame, history and compare.
test('the sync bar shows the branch, last fetch, pull and push, and a failed pull in a banner', async ({
  page,
}, info) => {
  await screens['source-control'](page);
  const bar = page.locator('.scm-sync');
  await expect(bar.getByRole('button', { name: /^Branch fix-login/ })).toBeVisible();
  await expect(bar.locator('.scm-fetched')).toHaveText('Fetched 5m ago');
  await expect(bar.getByRole('button', { name: 'Show Outgoing Commits' })).toHaveText('2');
  await expect(bar.getByRole('button', { name: 'Show Incoming Commits' })).toHaveCount(0);
  const asked = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/git/compare');
  await bar.getByRole('button', { name: 'Show Outgoing Commits' }).click();
  const q = new URL((await asked).url()).searchParams;
  expect([q.get('a'), q.get('b'), q.get('mode')]).toEqual(['origin/fix-login', 'HEAD', '2']);
  const compare = page.getByRole('region', { name: 'Compare' });
  await expect(compare.locator('.graph-compare-bar .bt')).toHaveText(['origin/fix-login', 'HEAD']);
  await expect(compare).toContainText('Add a test');
  await bar.getByRole('button', { name: /^Branch fix-login/ }).click();
  await expect(page.getByRole('option', { name: /origin\/release/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('branches.png') });
  await page.keyboard.press('Escape');
  await bar.getByRole('button', { name: 'Pull' }).click();
  await expect(page.locator('.scm-banner')).toContainText('Not possible to fast-forward');
  await page.screenshot({ path: info.outputPath('header.png') });
});

test('Fetch Automatically fetches once the last fetch is 5 minutes old', async ({ page }) => {
  // The stub's last fetch is 5 minutes before its own clock, so the page starts 3 minutes after it.
  await page.clock.install({ time: Date.now() - 120_000 });
  await screens['source-control'](page);
  const fetches: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/git/fetch') fetches.push(r.method());
  });
  await page.locator('.scm-more').getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Fetch Automatically' }).click();
  expect(await page.evaluate(() => localStorage.getItem('agentview.autoFetch'))).toBe('1');
  await page.clock.runFor(60_000);
  expect(fetches).toEqual([]);
  const fetched = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/git/fetch');
  await page.clock.runFor(120_000);
  await fetched;
  await page.locator('.scm-more').getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('menuitem', { name: 'Fetch Automatically' }).locator('.codicon-check')).toBeVisible();
});

test('the palette runs Git: Fetch and Git: Checkout to... with no file open', async ({ page }) => {
  await page.goto('/');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const run = async (label: string) => {
    await showPalette(page);
    await page.keyboard.type(label);
    await palette.getByRole('option', { name: new RegExp(label) }).click();
  };
  const fetched = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/git/fetch' && r.method() === 'POST');
  await run('Git: Fetch');
  await fetched;
  await expect(page.locator('.activitybar [data-view="changes"]')).toHaveClass(/active/);
  await run('Git: Checkout to');
  await expect(page.getByRole('textbox', { name: 'Switch branch' })).toBeFocused();
  for (const name of ['main', 'feature/search', 'origin/release'])
    await expect(page.getByRole('option', { name: new RegExp(`^${name}`) })).toBeVisible();
});

test('Previous from a working file opens HEAD, then its newest commit, and Next goes back', async ({ page }) => {
  await openExplorer(page);
  await page.locator('.ex-editors [data-path="src/login.ts"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open Changes with Previous Revision' }).click();
  const crumbs = page.locator('.cd-crumbs');
  const older = page.getByRole('button', { name: 'Open Previous Revision' });
  const newer = page.getByRole('button', { name: 'Open Next Revision' });
  await expect(crumbs).toContainText('login.ts (HEAD vs working tree)');
  await older.click();
  await expect(crumbs).toContainText('login.ts (abc1234)');
  await newer.click();
  await expect(crumbs).toContainText('login.ts');
  await expect(crumbs).not.toContainText('(');
  await expect(newer).toHaveCount(0);
  await older.click();
  await expect(crumbs).toContainText('login.ts (HEAD vs working tree)');
});

test('Open Changes with Branch or Tag opens the working file against the picked ref', async ({ page }) => {
  await openExplorer(page);
  const revs: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/git/file') revs.push(u.searchParams.get('rev') ?? '');
  });
  await page.locator('.ex-editors [data-path="src/login.ts"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open Changes with Branch or Tag...' }).click();
  const pick = page.getByRole('textbox', { name: 'Compare src/login.ts with' });
  await pick.fill('origin/main');
  await pick.press('Enter');
  await expect(page.locator('.cd-crumbs')).toContainText('login.ts (origin/main vs working tree)');
  expect(revs).toContain('e1e1e1e'.padEnd(40, '0'));
});

test('Open File at Revision opens the file read-only at the picked commit', async ({ page }) => {
  await openExplorer(page);
  await page.locator('.ex-editors [data-path="src/login.ts"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open File at Revision...' }).click();
  const pick = page.getByRole('listbox', { name: 'Open src/login.ts at' });
  const second = pick.getByRole('option').nth(1);
  const sha = (await second.locator('.detail').textContent())?.slice(0, 7) ?? '';
  expect(sha).toMatch(/^[0-9a-f]{7}$/);
  await second.click();
  await expect(page.locator('.cd-crumbs')).toContainText(`login.ts (${sha})`);
  await expect(page.locator('.cm-content')).toHaveAttribute('aria-readonly', 'true');
});

test('a stopped cherry-pick shows a banner with Continue and Abort behind a confirm', async ({ page }, info) => {
  await patchJson<object>(page, '/api/git/graph', (json) => ({ ...json, operation: 'cherry-pick' }));
  const conflict = { path: 'src/both.ts', status: 'M', staged: false, conflict: true };
  await patchJson<{ files: unknown[] }>(page, '/api/git/status', (json) => ({
    ...json,
    files: [...json.files, conflict],
  }));
  const posts: string[] = [];
  const staged: unknown[] = [];
  await page.route(
    (u) => /\/api\/git\/cherry-pick-(continue|abort)$/.test(u.pathname),
    (r) => {
      posts.push(new URL(r.request().url()).pathname);
      return r.fulfill({ json: { ok: true } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/git/stage',
    (r) => {
      staged.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const merge = page.locator('.scm-tree .sh').first();
  await expect(merge).toContainText('Merge changes');
  const row = page.getByRole('treeitem', { name: 'src/both.ts, Conflict' });
  await expect(row.locator('.scm-letter')).toHaveText('!');
  await row.hover();
  await row.getByRole('button', { name: 'Mark Resolved' }).click();
  await expect.poll(() => staged).toEqual([{ paths: ['src/both.ts'] }]);
  const banner = page.locator('.scm-operation');
  await expect(banner).toContainText('Cherry-pick in progress');
  await page.screenshot({ path: info.outputPath('conflict.png') });
  await banner.getByRole('button', { name: 'Continue' }).click();
  await expect.poll(() => posts).toEqual(['/api/git/cherry-pick-continue']);
  await banner.getByRole('button', { name: 'More cherry-pick actions' }).click();
  await page.getByRole('menuitem', { name: 'Abort cherry-pick' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Abort the cherry-pick?');
  await dialog.getByRole('button', { name: 'Abort' }).click();
  await expect.poll(() => posts).toEqual(['/api/git/cherry-pick-continue', '/api/git/cherry-pick-abort']);
});

const conflictMenu = async (page: Page, operation: string) => {
  await page.context().addCookies([{ name: 'av-conflict', value: operation, domain: 'localhost', path: '/' }]);
  await screens['source-control'](page);
  await page.getByRole('treeitem', { name: 'src/both.ts, Conflict' }).click({ button: 'right' });
  return page.getByRole('menu');
};

test('a conflicted row takes the whole file from one side, behind a Confirm when edited', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/resolve-file',
    (r) => {
      const body = r.request().postDataJSON();
      posts.push(body);
      return body.force
        ? r.fulfill({ json: { ok: true } })
        : r.fulfill({ status: 409, json: { error: 'src/both.ts has edits beyond the conflict markers' } });
    },
  );
  const menu = await conflictMenu(page, 'merge');
  await expect(menu.getByRole('menuitem', { name: 'Accept All Current' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Accept All Incoming' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Replace src/both.ts?');
  await dialog.getByRole('button', { name: 'Replace' }).click();
  await expect
    .poll(() => posts)
    .toEqual([
      { path: 'src/both.ts', side: 'theirs' },
      { path: 'src/both.ts', side: 'theirs', force: true },
    ]);
});

test('during a rebase the conflicted row and banner name both branches', async ({ page }) => {
  const menu = await conflictMenu(page, 'rebase');
  await expect(menu.getByRole('menuitem', { name: 'Accept All from main' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Accept All from fix-login' })).toBeVisible();
  await expect(page.locator('.scm-operation')).toContainText('Rebase of fix-login onto main in progress');
});

test('a rebase stopped by Edit Commit names the commit being edited', async ({ page }) => {
  await patchJson<object>(page, '/api/git/graph', (json) => ({
    ...json,
    operation: 'rebase',
    editing: { sha: 'abc1234', subject: 'Keep users signed in' },
  }));
  await screens['source-control'](page);
  const banner = page.locator('.scm-operation');
  await expect(banner).toContainText('Editing abc1234 Keep users signed in');
  await expect(banner.getByRole('button', { name: 'Continue' })).toBeVisible();
});

test('during a cherry-pick the conflicted row and banner name the picked commit', async ({ page }) => {
  const menu = await conflictMenu(page, 'cherry-pick');
  await expect(menu.getByRole('menuitem', { name: 'Accept All Current' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Accept All from e1e1e1e' })).toBeVisible();
  await expect(page.locator('.scm-operation')).toContainText(
    'Cherry-pick of e1e1e1e Fix the login redirect in progress',
  );
});

test('a diverged pull offers Pull with rebase or merge; a stopped rebase can continue, skip or abort', async ({
  page,
}, info) => {
  await patchJson<object>(page, '/api/git/graph', (json) => ({ ...json, operation: 'rebase' }));
  const posts: string[] = [];
  await page.route(
    (u) => /\/api\/git\/(pull-rebase|pull-merge|rebase-(continue|skip|abort))$/.test(u.pathname),
    (r) => {
      posts.push(new URL(r.request().url()).pathname.slice(9));
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  await page.getByRole('button', { name: 'Pull', exact: true }).click();
  const error = page.locator('.scm-banner.bn-err');
  await expect(error).toContainText('Not possible to fast-forward');
  const banner = page.locator('.scm-operation');
  await expect(banner).toContainText('Rebase in progress');
  await page.screenshot({ path: info.outputPath('rebase.png') });
  await error.getByRole('button', { name: 'Pull with rebase' }).click();
  await expect.poll(() => posts).toEqual(['pull-rebase']);
  await expect(error).toBeHidden();
  await page.getByRole('button', { name: 'Pull', exact: true }).click();
  await error.getByRole('button', { name: 'More pull actions' }).click();
  await page.getByRole('menuitem', { name: 'Pull with merge' }).click();
  await expect.poll(() => posts).toEqual(['pull-rebase', 'pull-merge']);
  await expect(error).toBeHidden();

  await banner.getByRole('button', { name: 'Continue' }).click();
  await banner.getByRole('button', { name: 'More rebase actions' }).click();
  await page.getByRole('menuitem', { name: 'Skip this commit' }).click();
  await banner.getByRole('button', { name: 'More rebase actions' }).click();
  await page.getByRole('menuitem', { name: 'Abort rebase' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Abort the rebase?');
  await dialog.getByRole('button', { name: 'Abort' }).click();
  await expect
    .poll(() => posts)
    .toEqual(['pull-rebase', 'pull-merge', 'rebase-continue', 'rebase-skip', 'rebase-abort']);
});

test('a pull blocked by local changes or untracked files offers Stash and Retry: stash, pull, pop', async ({
  page,
}, info) => {
  const posts: unknown[] = [];
  let blocked = true;
  let untracked = false;
  await page.route(
    (u) => /\/api\/git\/(pull|stash-push|stash-pop)$/.test(u.pathname),
    (r) => {
      const action = new URL(r.request().url()).pathname.slice(9);
      if (action === 'pull' && blocked) {
        blocked = false;
        return r.fulfill({ status: 409, json: { error: 'Local changes to 2 files block the pull\na.txt\nsrc/b.ts' } });
      }
      if (action === 'pull' && untracked) {
        untracked = false;
        return r.fulfill({ status: 409, json: { error: 'Untracked files (1 file) block the pull\nnew.txt' } });
      }
      posts.push([action, r.request().postDataJSON()]);
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  await page.getByRole('button', { name: 'Pull', exact: true }).click();
  const banner = page.locator('.scm-blocked');
  await expect(banner).toContainText('Local changes to 2 files block the pull: a.txt, src/b.ts');
  await page.screenshot({ path: info.outputPath('blocked.png') });
  await banner.getByRole('button', { name: 'Stash and Retry' }).click();
  await expect
    .poll(() => posts)
    .toEqual([
      ['stash-push', { message: 'autostash before pull' }],
      ['pull', {}],
      ['stash-pop', { ref: 'stash@{0}' }],
    ]);
  await expect(banner).toBeHidden();

  posts.length = 0;
  untracked = true;
  await page.getByRole('button', { name: 'Pull', exact: true }).click();
  await expect(banner).toContainText('Untracked files (1 file) block the pull: new.txt');
  await banner.getByRole('button', { name: 'Stash and Retry' }).click();
  await expect
    .poll(() => posts)
    .toEqual([
      ['stash-push', { message: 'autostash before pull', untracked: true }],
      ['pull', {}],
      ['stash-pop', { ref: 'stash@{0}' }],
    ]);
});

test('a rejected push offers Force Push (with lease) behind a Confirm', async ({ page }, info) => {
  const posts: string[] = [];
  await page.route(
    (u) => /\/api\/git\/push(-force)?$/.test(u.pathname),
    (r) => {
      const action = new URL(r.request().url()).pathname.slice(9);
      posts.push(action);
      return action === 'push'
        ? r.fulfill({
            status: 409,
            json: {
              error: ' ! [rejected]        fix-login -> fix-login (non-fast-forward)\nerror: failed to push some refs',
            },
          })
        : r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  await page.getByRole('button', { name: 'Push', exact: true }).click();
  const error = page.locator('.scm-banner.bn-err');
  await expect(error).toContainText('non-fast-forward');
  await page.screenshot({ path: info.outputPath('push-rejected.png') });
  await error.getByRole('button', { name: 'Force Push (with lease)...' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Force push fix-login?fix-login overwrites origin/fix-login');
  await dialog.getByRole('button', { name: 'Force Push' }).click();
  await expect.poll(() => posts).toEqual(['push', 'push-force']);
  await expect(error).toBeHidden();

  await page.getByRole('button', { name: 'Pull', exact: true }).click();
  await expect(error).toContainText('Not possible to fast-forward');
  await expect(error.getByRole('button', { name: 'Force Push (with lease)...' })).toHaveCount(0);
});

async function routeBlame(page: Page) {
  const day = 86_400_000;
  const content = Array.from({ length: 12 }, (_, i) => `export const line${i} = ${i};`).join('\n');
  const [a, b] = ['abc1234'.padEnd(40, '0'), 'e1e1e1e'.padEnd(40, '0')];
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: `${content}\n`, mtime: 1 } }),
  );
  await page.route(
    (u) => u.pathname === '/api/git/blame',
    (r) =>
      r.fulfill({
        json: {
          hunks: [
            { hash: b, start: 1, count: 5, orig: 1 },
            { hash: a, start: 6, count: 4, orig: 20 },
            { hash: '0'.repeat(40), start: 10, count: 1, orig: 10 },
            { hash: b, start: 11, count: 2, orig: 6 },
          ],
          commits: {
            [a]: {
              author: 'Ada',
              email: 'ada@x',
              at: Date.now() - 2 * day,
              subject: 'Keep the user signed in',
              message: 'Keep the user signed in\n\nThe session now lasts an hour.',
              path: 'server/src/session/compact.ts',
              base: 'def5678'.padEnd(40, '0'),
              from: 'server/src/session/compact.ts',
            },
            [b]: {
              author: 'Linus',
              email: 'linus@x',
              at: Date.now() - 90 * day,
              subject: 'Merge branch feature/search into main',
              message: 'Merge branch feature/search into main',
              path: 'server/src/session/compaction.ts',
            },
          },
          me: 'ada@x',
          origin: 'git@github.com:o/r.git',
        },
      }),
  );
}

test('blame shows inline, in the gutter and in a hover card that opens the commit', async ({ page }, info) => {
  await routeBlame(page);
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const pane = page.locator('.cd-pane');
  await pane.locator('.cm-content').getByText('line6 = 6').click();
  const inline = pane.locator('.cm-blame-inline');
  await expect(inline).toHaveText(/^you, 2d · Keep the user signed in$/);
  await expect(pane.locator('.cm-blame-recent')).toHaveText('You, modified · 2 authors');
  await pane.getByRole('button', { name: 'Blame gutter' }).click();
  const gutter = pane.locator('.cm-blame-gutter');
  await expect(gutter).toContainText('LI 3mo');
  await expect(gutter.locator('.cm-blame-h4').first()).toContainText('AD 2d');
  await inline.hover();
  const card = page.locator('.blame-card');
  await expect(card).toContainText('The session now lasts an hour.');
  await expect(card.locator('.blame-card-sha')).toHaveText('abc1234');
  await pane.screenshot({ path: info.outputPath('blame.png') });
  await card.getByRole('button', { name: 'Open commit' }).click();
  await expect(page.getByRole('region', { name: 'Commit details' })).toContainText('The session now lasts an hour');
  await pane.getByRole('button', { name: 'Blame gutter' }).click();
  await pane.locator('.cm-blame-recent').click();
  await expect(page.getByRole('region', { name: 'File history' }).locator('.graph-history-of')).toContainText(
    'compaction.ts',
  );
});

test("Open Changes in the blame card opens the commit's diff of the file under its old name", async ({ page }) => {
  await routeBlame(page);
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const pane = page.locator('.cd-pane');
  await pane.locator('.cm-content').getByText('line6 = 6').click();
  await pane.locator('.cm-blame-inline').hover();
  await page.locator('.blame-card').getByRole('button', { name: 'Open Changes' }).click();
  await expect(page.locator('.cd-crumbs')).toContainText('compact.ts (abc1234)');
  await expect(page.locator('.cm-deletedChunk, .cm-deletedLine').first()).toContainText('SESSION_MINUTES = 15');
});

test('Blame Prior to This Change opens the file at the parent commit with its blame', async ({ page }) => {
  await routeBlame(page);
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const pane = page.locator('.cd-pane');
  await pane.locator('.cm-content').getByText('line6 = 6').click();
  await pane.locator('.cm-blame-inline').hover();
  const prior = page.waitForRequest(
    (r) => r.url().includes('/api/git/blame') && new URL(r.url()).searchParams.get('rev') === 'def5678'.padEnd(40, '0'),
  );
  await page.locator('.blame-card').getByRole('button', { name: 'Blame Prior to This Change' }).click();
  await prior;
  await expect(page.locator('.cd-crumbs')).toContainText('compact.ts (def5678)');
  await expect(pane.locator('.cm-content')).toContainText('SESSION_MINUTES = 15');
  await expect(pane.locator('.cm-blame-recent')).toHaveText('You, modified · 2 authors');
  await pane.getByRole('button', { name: 'Blame gutter' }).click();
  await expect(pane.locator('.cm-blame-gutter')).toContainText('LI 3mo');
  await pane.getByRole('button', { name: 'Blame gutter' }).click();
});

test('the Explorer menu opens file and folder history and the file on GitHub', async ({ page }) => {
  await page.addInitScript(() => {
    window.open = (url) => {
      (window as unknown as { opened: string }).opened = String(url);
      return null;
    };
  });
  await openExplorer(page);
  const files = page.getByRole('tree', { name: 'Files' });
  await files.locator('[data-path="server/src/session/compaction.ts"]').click();
  await files.locator('[data-path="server/src/session/compaction.ts"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open File on GitHub' }).click();
  expect(await page.evaluate(() => (window as unknown as { opened: string }).opened)).toBe(
    'https://github.com/o/r/blob/fix-login/server/src/session/compaction.ts',
  );

  await openExplorer(page);
  const asked = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/git/log');
  await files.locator('[data-path="server"]').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Open File on GitHub' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Open Folder History' }).click();
  expect(new URL((await asked).url()).searchParams.get('path')).toBe('server');
  const folder = page.getByRole('region', { name: 'Folder history' });
  await expect(folder.locator('.graph-history-of')).toHaveText('server/');
  await expect(folder.locator('.sh-count')).toBeVisible();
  await expect(async () => {
    await folder.getByRole('button', { name: 'Folder history' }).hover();
    await folder.getByRole('button', { name: 'Show history of the open file' }).click({ timeout: 1000 });
  }).toPass();
  await expect(page.getByRole('region', { name: 'File history' }).locator('.graph-history-of')).toHaveText(
    'compaction.ts',
  );
});

test('Compare with Working Tree lists files on disk and opens them editable', async ({ page }, info) => {
  const asked: URLSearchParams[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/compare',
    (r) => {
      asked.push(new URL(r.request().url()).searchParams);
      return r.fulfill({
        json: {
          files: [
            { path: 'src/login.ts', additions: 3, deletions: 1 },
            { path: 'src/old.ts', additions: 0, deletions: 1 },
          ],
          diff: [
            'diff --git a/src/login.ts b/src/login.ts\n--- a/src/login.ts\n+++ b/src/login.ts\n@@ -1 +1,3 @@\n-a\n+b\n+c\n+d\n',
            'diff --git a/src/old.ts b/src/old.ts\ndeleted file mode 100644\n--- a/src/old.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-gone\n',
          ].join(''),
          commits: [],
          from: 'e1e1e1e'.padEnd(40, '0'),
        },
      });
    },
  );
  await screens['source-control'](page);
  const lists = page.getByRole('region', { name: 'References' });
  await lists.getByRole('treeitem', { name: 'Branch main', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Compare with Working Tree' }).click();
  const compare = page.getByRole('region', { name: 'Compare' });
  await expect(compare.locator('.graph-compare-bar .bt')).toHaveText(['main', 'Working Tree']);
  await expect(compare.getByRole('button', { name: 'Swap sides' })).toBeDisabled();
  await expect(compare.locator('.scm-commit-row')).toHaveCount(0);
  expect(asked[0].get('a')).toBe('main');
  expect(asked[0].get('b')).toBe('WORKTREE');
  await compare.getByRole('treeitem', { name: /^old\.ts/ }).click();
  await expect(compare.locator('.scm-file-diff').nth(1)).toContainText('gone');
  await compare.screenshot({ path: info.outputPath('compare-worktree.png') });
  await compare.getByRole('treeitem', { name: /^login\.ts/ }).click();
  await expect(page.locator('.cd-crumbs')).toContainText('login.ts (main vs working tree)');
  await page.getByRole('button', { name: 'Show the change against the compared commit' }).click();
  await expect(page.locator('.cm-content')).not.toHaveAttribute('aria-readonly', 'true');
});

test('Copy GitHub Link to Lines copies a permalink to the selected lines', async ({ page }) => {
  await routeBlame(page);
  await page.addInitScript(() => {
    const w = window as unknown as { copied: Promise<string> };
    Object.defineProperty(navigator.clipboard, 'write', {
      value: (items: ClipboardItem[]) => {
        w.copied = items[0].getType('text/plain').then((b) => b.text());
        return Promise.resolve();
      },
    });
  });
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const content = page.locator('.cd-pane .cm-content');
  await content.getByText('line2 = 2').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+End');
  const palette = await showPalette(page);
  await page.keyboard.type('Copy GitHub Link to Lines');
  await palette.getByRole('option', { name: /Copy GitHub Link to Lines/ }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { copied?: Promise<string> }).copied))
    .toMatch(/^https:\/\/github\.com\/o\/r\/blob\/\w+\/server\/src\/session\/compaction\.ts#L3-L4$/);
});

test('File history of a changed file starts with its uncommitted changes', async ({ page }) => {
  await openExplorer(page);
  await page.locator('.ex-editors [data-path="src/login.ts"]').click();
  await page.locator('.activitybar [data-view="changes"]').click();
  const history = page.getByRole('region', { name: 'File history' });
  const row = history.locator('.graph-uncommitted');
  await expect(row).toHaveText(/Uncommitted changes/);
  await row.click();
  await expect(page.locator('.cd-crumbs')).toContainText('login.ts (HEAD vs working tree)');
  await expect(row).toHaveAttribute('aria-selected', 'true');
});
