import { expect, test } from './test';
import { patchJson, screens, showPalette } from './screens';

// The Source Control commit box and Changes list on the stub: generate, commit and sync, amend, stash, undo.
test('Generate Commit Message fills the box and asks before replacing typed text', async ({ page }, info) => {
  let answer = 'Add login retry';
  await page.route(
    (u) => u.pathname === '/api/git/commit-message',
    (r) => r.fulfill({ json: { message: answer } }),
  );
  await screens['source-control'](page);
  const box = page.getByRole('textbox', { name: 'Commit message' });
  await page.getByRole('button', { name: 'Generate Commit Message' }).click();
  await expect(box).toHaveValue('Add login retry');

  answer = 'Fix login retry';
  await showPalette(page);
  await page.keyboard.type('Git: Generate Commit');
  await page.getByRole('option', { name: /Git: Generate Commit Message/ }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Replace message?');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(box).toHaveValue('Add login retry');
  await page.getByRole('button', { name: 'Generate Commit Message' }).click();
  await dialog.getByRole('button', { name: 'Replace' }).click();
  await expect(box).toHaveValue('Fix login retry');
  await page.locator('.scm-commit').screenshot({ path: info.outputPath('generate.png') });
});

test('copies the working changes as a patch and applies one from the clipboard', async ({ page }) => {
  const revs: string[] = [];
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/patch',
    (r) => {
      revs.push(new URL(r.request().url()).searchParams.get('rev') ?? '');
      return r.fulfill({ json: { patch: '' } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/git/apply-patch',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  await page.locator('.graph-work').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy Changes (Patch)' }).click();
  await expect.poll(() => revs).toEqual(['work']);

  const patch = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n';
  await page.evaluate((text) => {
    Object.defineProperty(navigator.clipboard, 'readText', { value: () => Promise.resolve(text) });
  }, patch);
  await page.locator('.scm-more').getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Apply Patch from Clipboard...' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('It changes 1 file');
  await expect(dialog.getByRole('listitem')).toHaveText(['src/a.ts']);
  await dialog.getByRole('button', { name: 'Apply Patch' }).click();
  await expect.poll(() => posts).toEqual([{ patch }]);
});

test('Undo Commit shows on an unpushed HEAD only, asks first and refills the message', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/undo-commit',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true, message: 'Keep the user signed in\n\nBody line' } });
    },
  );
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  await graph.locator('.graph-row').filter({ hasText: 'Keep the user signed in' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Undo Commit...' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Undo the last commit?');
  await dialog.getByRole('button', { name: 'Undo Commit' }).click();
  await expect.poll(() => posts).toEqual([{ hash: 'abc1234'.padEnd(40, '0') }]);
  await expect(page.getByRole('textbox', { name: 'Commit message' })).toHaveValue(
    'Keep the user signed in\n\nBody line',
  );
});

test('the Amend switch prefills the HEAD message and posts commit with amend', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/commit',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const box = page.locator('.scm-commit');
  await box.getByRole('switch', { name: 'Amend' }).check();
  await expect(box.getByRole('textbox', { name: 'Commit message' })).toHaveValue(
    /^Keep the user signed in.*\n\nThe session/,
  );
  await box.getByRole('textbox', { name: 'Commit message' }).fill('Reword it');
  await box.getByRole('button', { name: 'Amend', exact: true }).click();
  await expect.poll(() => posts).toEqual([{ message: 'Reword it', amend: true }]);
});

test('Stash Changes asks for a message and stashes all changes, one file or the staged part', async ({
  page,
}, info) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/stash-push',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const head = page.locator('.sh').filter({ hasText: /^Changes/ });
  await head.hover();
  await head.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Stash Changes...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Stash changes' });
  await dialog.getByLabel('Message').fill('wip login');
  await dialog.getByLabel('Include untracked files').check();
  await page.screenshot({ path: info.outputPath('stash.png') });
  await dialog.getByRole('button', { name: 'Stash' }).click();
  await page.getByRole('treeitem', { name: /^src\/login\.ts/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Stash Changes...' }).click();
  await expect(page.getByRole('dialog', { name: 'Stash changes' })).toContainText('Stash src/login.ts');
  await page.getByRole('dialog', { name: 'Stash changes' }).getByRole('button', { name: 'Stash' }).click();
  const stagedHead = page.locator('.sh').filter({ hasText: /^Staged changes/ });
  await stagedHead.hover();
  await stagedHead.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Stash Staged Changes...' }).click();
  const stagedDialog = page.getByRole('dialog', { name: 'Stash staged changes' });
  await expect(stagedDialog.getByLabel('Include untracked files')).toHaveCount(0);
  await stagedDialog.getByRole('button', { name: 'Stash' }).click();
  await expect
    .poll(() => posts)
    .toEqual([
      { message: 'wip login', untracked: true },
      { message: '', untracked: false, paths: ['src/login.ts'] },
      { message: '', untracked: false, staged: true },
    ]);
});

test('Commit & Sync commits, pulls, then pushes; a rejected push keeps the commit', async ({ page }, info) => {
  const posts: string[] = [];
  await page.route(
    (u) => /\/api\/git\/(commit|pull|push)$/.test(u.pathname),
    (r) => {
      const action = new URL(r.request().url()).pathname.slice(9);
      posts.push(action);
      return action === 'push' && posts.length > 3
        ? r.fulfill({ status: 409, json: { error: ' ! [rejected]        fix-login -> fix-login (fetch first)' } })
        : r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const box = page.getByRole('textbox', { name: 'Commit message' });
  await box.fill('Add login retry');
  await page.locator('.scm-commit').getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Commit & Sync' }).click();
  await expect.poll(() => posts).toEqual(['commit', 'pull', 'push']);
  await expect(box).toHaveValue('');

  await box.fill('Fix login retry');
  await showPalette(page);
  await page.keyboard.type('Git: Commit & Push');
  await page.getByRole('option', { name: /Git: Commit & Push/ }).click();
  await expect.poll(() => posts).toEqual(['commit', 'pull', 'push', 'commit', 'push']);
  const error = page.locator('.scm-banner.bn-err');
  await expect(error).toContainText('fetch first');
  await expect(error.getByRole('button', { name: 'Force Push (with lease)...' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('commit-push.png') });
});

test('Commit & Sync on a branch without an upstream only pushes', async ({ page }) => {
  const posts: string[] = [];
  await page.route(
    (u) => /\/api\/git\/(commit|pull|push)$/.test(u.pathname),
    (r) => {
      posts.push(new URL(r.request().url()).pathname.slice(9));
      return r.fulfill({ json: { ok: true } });
    },
  );
  await patchJson<object>(page, '/api/git/graph', (json) => ({ ...json, upstream: undefined }));
  await screens['source-control'](page);
  await page.getByRole('textbox', { name: 'Commit message' }).fill('Add login retry');
  await page.locator('.scm-commit').getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Commit & Sync' }).click();
  await expect.poll(() => posts).toEqual(['commit', 'push']);
});

test('Commit with nothing staged asks to stage all changes, then commits', async ({ page }) => {
  const posts: string[] = [];
  await page.route(
    (u) => /\/api\/git\/(stage|commit)$/.test(u.pathname),
    (r) => {
      posts.push(new URL(r.request().url()).pathname.slice(9));
      return r.fulfill({ json: { ok: true } });
    },
  );
  await patchJson<{ files: unknown[] }>(page, '/api/git/status', (json) => ({
    ...json,
    files: [
      { path: 'src/login.ts', status: 'M', staged: false },
      { path: 'src/retry.ts', status: '?', staged: false },
    ],
  }));
  await screens['source-control'](page);
  await page.getByRole('textbox', { name: 'Commit message' }).fill('Add login retry');
  await page.locator('.scm-commit').getByRole('button', { name: 'Commit', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Stage all 2 changes and commit?');
  await dialog.getByRole('button', { name: 'Stage All & Commit' }).click();
  await expect.poll(() => posts).toEqual(['stage', 'commit']);
});

test('the commit box counts a subject over 50 characters', async ({ page }, info) => {
  await screens['source-control'](page);
  const box = page.getByRole('textbox', { name: 'Commit message' });
  const count = page.locator('.scm-count');
  await box.fill('x'.repeat(50));
  await expect(count).toHaveCount(0);
  await box.fill('Add a retry with backoff to the login request handler now\nbody');
  await expect(count).toHaveText('57/50');
  await page.locator('.scm-commit').screenshot({ path: info.outputPath('count.png') });
});

test('the commit message survives a switch to Explorer and back', async ({ page }) => {
  await screens['source-control'](page);
  const box = page.getByRole('textbox', { name: 'Commit message' });
  await box.fill('Keep the draft');
  await page.locator('.activitybar [data-view="explorer"]').click();
  await expect(box).toHaveCount(0);
  await page.locator('.activitybar [data-view="changes"]').click();
  await expect(box).toHaveValue('Keep the draft');
});

test('a staged row opens HEAD against the index read-only with Unstage Change', async ({ page }, info) => {
  const head = 'a\nb\nc\nd\ne\nf\ng\nh\n';
  const index = head.replace('b\n', 'B\n');
  await patchJson<{ files: unknown[] }>(page, '/api/git/status', (json) => ({
    ...json,
    files: [
      { path: 'src/login.ts', status: 'M', staged: true },
      { path: 'src/login.ts', status: 'M', staged: false },
    ],
  }));
  await page.route(
    (u) => u.pathname === '/api/git/file',
    (r) => {
      const rev = new URL(r.request().url()).searchParams.get('rev');
      return r.fulfill({ json: { exists: true, binary: false, content: rev === 'INDEX' ? index : head } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: index.replace('g\n', 'G\n'), original: head, mtime: 1 } }),
  );
  const unstaged = page.waitForRequest((r) => r.url().includes('/api/git/unstage-hunk'));
  await page.route(
    (u) => u.pathname === '/api/git/unstage-hunk',
    (r) => r.fulfill({ json: { ok: true } }),
  );
  await screens['source-control'](page);
  const rows = page.locator('.sidebar .scm-file').filter({ hasText: 'login.ts' });
  await rows.first().click();
  const pane = page.locator('.cd-pane');
  await expect(page.locator('.cd-crumbs')).toContainText('login.ts (Index)');
  await expect(pane.locator('.cm-content')).toHaveAttribute('aria-readonly', 'true');
  await expect(pane.locator('.cm-content')).not.toContainText('G');
  await pane.locator('.cd-chg-modify').click();
  const peek = pane.locator('.cd-peek');
  await expect(peek.getByRole('button', { name: 'Stage Change', exact: true })).toHaveCount(0);
  await expect(peek.getByRole('button', { name: 'Revert Change' })).toHaveCount(0);
  await pane.screenshot({ path: info.outputPath('staged-index.png') });
  await peek.getByRole('button', { name: 'Unstage Change' }).click();
  expect((await unstaged).postDataJSON()).toEqual({ path: 'src/login.ts', content: head });
  await rows.nth(1).click();
  await expect(page.locator('.cd-crumbs')).not.toContainText('(Index)');
  await expect(pane.locator('.cm-content')).toContainText('G');
});

test('a group shows 500 rows, Show more adds 500, and Stage All sends every path', async ({ page }) => {
  const files = Array.from({ length: 5000 }, (_, i) => ({ path: `gen/out/f-${i}.js`, status: '?', staged: false }));
  const posts: Record<string, unknown> = {};
  await page.route(
    (u) => u.pathname === '/api/git/status',
    (r) => r.fulfill({ json: { branch: 'main', ahead: 0, behind: 0, hashes: {}, files } }),
  );
  await page.route(
    (u) => u.pathname === '/api/git/stage' || u.pathname === '/api/git/ignore',
    (r) => {
      posts[new URL(r.request().url()).pathname] = r.request().postDataJSON();
      return r.fulfill({ json: { ok: true } });
    },
  );
  await page.goto('/');
  await page.locator('.activitybar [data-view="changes"]').click();
  const more = page.getByRole('button', { name: 'Show 500 more of 4500' });
  await expect(more).toBeVisible();
  await expect(page.locator('.scm-tree').getByText(/^f-\d+\.js$/)).toHaveCount(500);
  await more.click();
  await expect(page.locator('.scm-tree').getByText(/^f-\d+\.js$/)).toHaveCount(1000);
  await expect(page.getByRole('button', { name: 'Show 500 more of 4000' })).toBeVisible();

  const head = page.locator('.sh').filter({ hasText: /^Changes/ });
  await head.hover();
  await head.getByRole('button', { name: 'Stage All Changes' }).click();
  await expect.poll(() => (posts['/api/git/stage'] as { paths: string[] } | undefined)?.paths.length).toBe(5000);
  await expect(page.locator('.scm-tree')).toContainText('Most new files are in gen/');
  await page.getByRole('button', { name: 'Add folder to .gitignore' }).click();
  await expect.poll(() => posts['/api/git/ignore']).toEqual({ paths: ['gen/'] });
});

test('Git: Stage Selected Ranges stages two lines of a three-line change', async ({ page }, info) => {
  const head = 'a\nb\nc\nd\ne\nf\n';
  const work = 'a\nB\nC\nD\ne\nf\n';
  await patchJson<{ files: unknown[] }>(page, '/api/git/status', (json) => ({
    ...json,
    files: [{ path: 'src/login.ts', status: 'M', staged: false }],
  }));
  await page.route(
    (u) => u.pathname === '/api/git/file',
    (r) => r.fulfill({ json: { exists: true, binary: false, content: head } }),
  );
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: work, original: head, mtime: 1 } }),
  );
  const staged = page.waitForRequest((r) => r.url().includes('/api/git/stage-hunk'));
  await page.route(
    (u) => u.pathname === '/api/git/stage-hunk',
    (r) => r.fulfill({ json: { ok: true } }),
  );
  await screens['source-control'](page);
  await page.locator('.sidebar .scm-file').filter({ hasText: 'login.ts' }).click();
  const pane = page.locator('.cd-pane');
  const toggle = pane.getByRole('button', { name: 'Show the change against the last commit' });
  if ((await toggle.getAttribute('aria-pressed')) !== 'false') await toggle.click();
  await expect(pane.locator('.cd-chg-modify')).toHaveCount(3);
  await pane.locator('.cm-line', { hasText: /^C$/ }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+End');
  await pane.screenshot({ path: info.outputPath('stage-ranges.png') });
  await showPalette(page);
  await page.keyboard.type('Git: Stage Selected');
  await page.getByRole('option', { name: /Git: Stage Selected Ranges/ }).click();
  expect((await staged).postDataJSON()).toEqual({ path: 'src/login.ts', content: 'a\nb\nC\nD\ne\nf\n' });
});

test('Show Git Output lists runs newest first, polls and stops a running one, opens from a running push and toasts a stopped one', async ({
  page,
}, info) => {
  let gets = 0;
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  const stops: string[] = [];
  let pushError = 'error: failed to push some refs';
  await page.route(
    (u) => u.pathname === '/api/git/output/stop',
    (r) => {
      stops.push(new URL(r.request().url()).searchParams.get('id') ?? '');
      return r.fulfill({ json: { ok: true } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/git/output',
    async (r) => {
      gets++;
      return r.fallback();
    },
  );
  await page.route(
    (u) => u.pathname === '/api/git/push',
    async (r) => {
      await held;
      return r.fulfill({ status: 409, json: { error: pushError } });
    },
  );
  await screens['source-control'](page);
  await page.locator('.scm-more').getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Show Git Output' }).click();
  const dialog = page.getByRole('dialog', { name: 'Git Output' });
  const rows = dialog.locator('.scm-output-run');
  await expect(rows).toHaveCount(3);
  await expect(rows.locator('.scm-output-args')).toHaveText([
    'git push origin fix-login',
    'git checkout -q release --',
    'git commit -q -m Add login retry',
  ]);
  await expect(rows.nth(0).getByRole('status', { name: 'Running' })).toBeVisible();
  const tail = rows.nth(0).locator('.scm-output-text');
  await expect(tail).toContainText('pre-push: check 1 passed');
  await expect(tail).toContainText('Writing objects: 60%');
  expect(
    await tail.evaluate((el) => [
      el.scrollHeight > el.clientHeight,
      el.scrollHeight - el.scrollTop - el.clientHeight < 8,
    ]),
  ).toEqual([true, true]);
  await rows.nth(0).getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => stops).toEqual(['3']);
  await expect(page.locator('.scm-banner.bn-err')).toHaveCount(0);
  await expect(rows.nth(1).locator('.scm-output-code')).toHaveText('exit 1');
  await rows.nth(1).getByRole('button').click();
  await expect(rows.nth(1).locator('.scm-output-text')).toContainText('would be overwritten by checkout');
  await page.evaluate(() => {
    const w = window as unknown as { copied: string[] };
    w.copied = [];
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: (t: string) => {
        w.copied.push(t);
        return Promise.resolve();
      },
    });
  });
  const copied = () => page.evaluate(() => (window as unknown as { copied: string[] }).copied);
  await rows.nth(1).getByRole('button', { name: 'Copy' }).click();
  await expect(rows.nth(1).getByRole('button', { name: 'Copied' })).toBeVisible();
  expect((await copied())[0]).toBe(
    'git checkout -q release --\nexit 1\nerror: Your local changes to the following files would be overwritten by checkout:\n\tsrc/login.ts\nPlease commit your changes or stash them before you switch branches.\nAborting',
  );
  await dialog.getByRole('button', { name: 'Copy All' }).click();
  await expect.poll(async () => (await copied()).length).toBe(2);
  expect((await copied())[1].split('\n\n')).toHaveLength(3);
  await expect.poll(() => gets).toBeGreaterThan(1);
  await dialog.screenshot({ path: info.outputPath('git-output.png') });
  await dialog.getByRole('switch', { name: 'Show read commands' }).click();
  await expect(rows).toHaveCount(4);
  await expect(rows.first().locator('.scm-output-args')).toHaveText('git status --porcelain=v2 -b -z -uall');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Push', exact: true }).click();
  await page
    .locator('.scm-banner.bn-info', { hasText: 'Pushing...' })
    .getByRole('button', { name: 'Show Output' })
    .click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('.scm-banner.bn-info', { hasText: 'Pushing...' }).getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => stops).toEqual(['3', '3']);
  pushError = 'git push was stopped';
  release();
  await expect(page.locator('.ui-toast')).toContainText('Push stopped');
  await expect(page.locator('.scm-banner.bn-info', { hasText: 'Pushing...' })).toBeHidden();
  await expect(page.locator('.scm-banner.bn-err')).toHaveCount(0);

  await showPalette(page);
  await page.keyboard.type('Git: Show Git Output');
  await page.getByRole('option', { name: /Git: Show Git Output/ }).click();
  await expect(dialog).toBeVisible();
});

test('a running commit disables Commit and shows Committing... with Show Output', async ({ page }) => {
  let posts = 0;
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route(
    (u) => u.pathname === '/api/git/commit',
    async (r) => {
      posts++;
      await held;
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const box = page.locator('.scm-commit');
  await box.getByRole('textbox', { name: 'Commit message' }).fill('Hold the hook');
  const commit = box.getByRole('button', { name: 'Commit', exact: true });
  await commit.click();
  await expect(commit).toBeDisabled();
  await expect(box.getByRole('button', { name: 'More actions' })).toBeDisabled();
  await box.getByRole('textbox', { name: 'Commit message' }).press('Meta+Enter');
  await box.locator('.scm-banner', { hasText: 'Committing...' }).getByRole('button', { name: 'Show Output' }).click();
  await expect(page.getByRole('dialog', { name: 'Git Output' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(posts).toBe(1);
  release();
  await expect(box.locator('.scm-banner')).toBeHidden();
  await expect(box.getByRole('textbox', { name: 'Commit message' })).toHaveValue('');
});

test('a fetch shows nothing at first, then Fetching... with Stop after 3s', async ({ page }) => {
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  const stops: string[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/fetch',
    async (r) => {
      await held;
      return r.fulfill({ json: { ok: true } });
    },
  );
  await page.route(
    (u) => u.pathname === '/api/git/output',
    (r) => r.fulfill({ json: { runs: [{ id: 9, args: ['fetch'], at: Date.now(), running: true, write: true }] } }),
  );
  await page.route(
    (u) => u.pathname === '/api/git/output/stop',
    (r) => {
      stops.push(new URL(r.request().url()).searchParams.get('id') ?? '');
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  await page.locator('.scm-sync').getByRole('button', { name: 'Fetch' }).click();
  const banner = page.locator('.scm-banner.bn-info', { hasText: 'Fetching...' });
  await page.waitForTimeout(1000);
  await expect(banner).toHaveCount(0);
  await expect(banner).toBeVisible({ timeout: 5000 });
  await expect(banner.getByRole('button', { name: 'Show Output' })).toBeVisible();
  await banner.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => stops).toEqual(['9']);
  release();
  await expect(banner).toHaveCount(0);
});

test('a stale index.lock offers Remove Lock File... in the header banner and the Changes error', async ({ page }) => {
  const lock = "fatal: Unable to create '/repo/.git/index.lock': File exists.";
  const removed: string[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/pull' || u.pathname === '/api/git/stage',
    (r) => r.fulfill({ status: 500, json: { error: lock } }),
  );
  await page.route(
    (u) => u.pathname === '/api/git/output',
    (r) => r.fulfill({ json: { runs: [] } }),
  );
  await page.route(
    (u) => u.pathname === '/api/git/remove-lock',
    (r) => {
      removed.push(r.request().method());
      return r.fulfill({ json: { ok: true, path: '/repo/.git/index.lock' } });
    },
  );
  await screens['source-control'](page);
  await page.getByRole('button', { name: 'Pull', exact: true }).click();
  const banner = page.locator('.scm-banner.bn-err');
  await banner.getByRole('button', { name: 'Remove Lock File...' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('/repo/.git/index.lock');
  await expect(dialog).toContainText('Close other git tools');
  await dialog.getByRole('button', { name: 'Remove Lock File' }).click();
  await expect.poll(() => removed).toEqual(['POST']);
  await expect(banner).toHaveCount(0);

  const head = page.locator('.sh').filter({ hasText: /^Changes/ });
  await head.hover();
  await head.getByRole('button', { name: 'Stage All Changes' }).click();
  const error = page.locator('.scm-error');
  await expect(error.getByRole('button', { name: 'Show Output' })).toBeVisible();
  await error.getByRole('button', { name: 'Remove Lock File...' }).click();
  await dialog.getByRole('button', { name: 'Remove Lock File' }).click();
  await expect.poll(() => removed).toEqual(['POST', 'POST']);
  await expect(error).toHaveCount(0);
});
