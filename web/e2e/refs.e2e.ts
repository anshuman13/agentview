import { expect, type Locator, test } from './test';
import { patchJson, screens } from './screens';

// The Source Control ref lists on the stub: branches, remotes, tags, stashes, worktrees and the reflog.
test('a stash row has the stash menu and lists its untracked files', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/stash-branch',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const row = page
    .getByRole('tree', { name: 'Commit graph' })
    .locator('.graph-row')
    .filter({ hasText: 'half-done search' });
  await row.click({ button: 'right' });
  const items = page.getByRole('menuitem');
  await expect(items).toHaveText([
    'Apply Stash',
    'Pop Stash',
    'Create Branch from Stash...',
    'Rename Stash...',
    'Drop Stash...',
    'Copy SHA',
    'Compare with HEAD',
  ]);
  await items.filter({ hasText: 'Drop Stash' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Drop stash@{0}?');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await row.click({ button: 'right' });
  await items.filter({ hasText: 'Create Branch from Stash' }).click();
  const create = page.getByRole('alertdialog');
  await expect(create).toContainText('Create branch from stash@{0}');
  await create.getByRole('textbox').fill('search-wip');
  await create.getByRole('button', { name: 'Create Branch' }).click();
  await expect.poll(() => posts).toEqual([{ name: 'search-wip', ref: 'stash@{0}' }]);
  await row.click();
  const details = page.getByRole('region', { name: 'Commit details' });
  await expect(details.getByRole('treeitem', { name: 'src/search.test.ts, Untracked' })).toBeVisible();
  await expect(details.getByRole('treeitem', { name: 'src/search.ts, Modified' })).toBeVisible();
});

test('ref lists show branches, remotes, tags, stashes, worktrees and contributors', async ({ page }, info) => {
  await screens['source-control'](page);
  const lists = page.getByRole('region', { name: 'References' });
  for (const name of ['Remotes', 'Tags', 'Stashes', 'Worktrees', 'Contributors'])
    await lists.getByRole('button', { name, exact: true }).click();
  await expect(lists.getByRole('treeitem', { name: 'Branch fix-login, current' })).toContainText('↑2');
  await expect(lists.getByRole('treeitem', { name: 'Remote branch origin/release' })).toBeVisible();
  await lists.getByRole('treeitem', { name: /WIP on fix-login/ }).click();
  await expect(lists.getByRole('treeitem', { name: /session\.ts/ })).toBeVisible();
  await expect(lists.getByRole('treeitem', { name: /feature\/search.*app-search/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('refs.png'), fullPage: true });

  const stash = lists.getByRole('treeitem', { name: /WIP on fix-login/ });
  await stash.hover();
  await stash.getByRole('button', { name: 'Drop Stash...' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Drop stash@{0}?');
  await page.keyboard.press('Escape');
  await stash.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Create Branch from Stash...' })).toBeVisible();
  await page.keyboard.press('Escape');

  await lists.getByRole('treeitem', { name: 'Branch main' }).click();
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  await expect(graph.locator('.graph-row.selected')).toContainText('Merge branch feature/search into main');
  await lists.getByRole('treeitem', { name: /^v0\.1\.0/ }).click();
  await expect(graph.locator('.graph-row.selected')).toContainText('Change number 294');
  await expect(graph.locator('.graph-row.selected')).toBeInViewport();

  await lists.getByRole('treeitem', { name: /^Grace Hopper/ }).click();
  await expect(page.getByRole('searchbox', { name: /Search commits/ })).toHaveValue('author:grace@example.com');
  await expect(graph.locator('.graph-row').first()).toContainText('Add a test');
});

test('a stash file opens its diff read-only, an untracked one from the third parent', async ({ page }, info) => {
  const revs: string[] = [];
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/stash-file',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/git/file') revs.push(u.searchParams.get('rev') ?? '');
  });
  await screens['source-control'](page);
  const lists = page.getByRole('region', { name: 'References' });
  await lists.getByRole('button', { name: 'Stashes', exact: true }).click();
  await lists.getByRole('treeitem', { name: /WIP on fix-login/ }).click();
  await lists.getByRole('treeitem', { name: /^login\.ts/ }).click();
  await expect(page.locator('.cd-crumbs')).toContainText('login.ts (stash@{0})');
  await expect(page.locator('.cm-deletedChunk, .cm-deletedLine').first()).toContainText('SESSION_MINUTES = 15');
  await expect(page.locator('.cm-content')).toHaveAttribute('aria-readonly', 'true');
  await page.screenshot({ path: info.outputPath('stash-diff.png') });

  await lists.getByRole('treeitem', { name: /^session\.ts/ }).click({ button: 'right' });
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
    'Open Changes',
    'Open Changes with Working File',
    'Restore File from Stash',
    'Copy Path',
  ]);
  await page.getByRole('menuitem', { name: 'Open Changes', exact: true }).click();
  await expect(page.locator('.cd-crumbs')).toContainText('session.ts (stash@{0})');
  expect(revs).toContain(`${'c0c0c0c'.padEnd(40, '0')}^3`);

  // No working changes in session.ts: restored at once. login.ts has some, so it asks first.
  await lists.getByRole('treeitem', { name: /^session\.ts/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Restore File from Stash' }).click();
  await expect.poll(() => posts).toEqual([{ ref: 'stash@{0}', path: 'src/session.ts' }]);
  await lists.getByRole('treeitem', { name: /^login\.ts/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Restore File from Stash' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Restore src/login.ts from stash@{0}?');
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect.poll(() => posts).toHaveLength(2);
});

test('a branch label in the graph carries the branch menu', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/merge',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const label = page.locator('.graph-row .graph-ref').filter({ hasText: 'feature/search' });
  await label.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Delete Branch...' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Copy SHA' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Merge into fix-login' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('radio', { name: 'Merge commit' }).click();
  await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect.poll(() => posts).toEqual([{ ref: 'feature/search', mode: 'no-ff' }]);
  await page.locator('.graph-ref.head').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Rename Branch...' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^Merge into/ })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Delete Branch...' })).toHaveCount(0);
});

test('branch menus push, fast-forward and set the upstream of a branch that is not checked out', async ({ page }) => {
  const posts: [string, unknown][] = [];
  await page.route(
    (u) => ['/api/git/push-branch', '/api/git/ff-branch', '/api/git/set-upstream'].includes(u.pathname),
    (r) => {
      posts.push([new URL(r.request().url()).pathname.slice(9), r.request().postDataJSON()]);
      return r.fulfill({ json: { ok: true } });
    },
  );
  await patchJson<{ branches: { name: string; behind: number }[] }>(page, '/api/git/refs', (refs) => ({
    ...refs,
    branches: refs.branches.map((b) => (b.name === 'main' ? { ...b, behind: 3 } : b)),
  }));
  await screens['source-control'](page);
  const lists = page.getByRole('region', { name: 'References' });
  await lists.getByRole('treeitem', { name: 'Branch main' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Push main' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Fast-forward main' }).click();
  await lists.getByRole('treeitem', { name: 'Branch feature/search' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Fast-forward feature/search' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Push feature/search' }).click();
  await lists.getByRole('treeitem', { name: 'Branch main' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Set Upstream...' }).click();
  const pick = page.getByRole('textbox', { name: 'Upstream of main' });
  await pick.fill('release');
  await pick.press('Enter');
  await page.locator('.graph-row .graph-ref').filter({ hasText: 'feature/search' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Fast-forward feature/search' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Set Upstream...' }).click();
  await page.getByRole('option', { name: /No upstream/ }).click();
  await expect
    .poll(() => posts)
    .toEqual([
      ['ff-branch', { name: 'main' }],
      ['push-branch', { name: 'feature/search' }],
      ['set-upstream', { name: 'main', upstream: 'origin/release' }],
      ['set-upstream', { name: 'feature/search', upstream: '' }],
    ]);
});

test('branch and tag menus merge, push and delete tags and worktrees', async ({ page }) => {
  const posts: [string, unknown][] = [];
  await page.route(
    (u) =>
      [
        '/api/git/merge',
        '/api/git/rebase',
        '/api/git/delete-branch',
        '/api/git/delete-tag',
        '/api/git/push-tag',
        '/api/git/worktree-add',
        '/api/git/worktree-remove',
        '/api/git/rename-branch',
        '/api/git/delete-remote-branch',
      ].includes(u.pathname),
    (r) => {
      posts.push([new URL(r.request().url()).pathname.slice(9), r.request().postDataJSON()]);
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const lists = page.getByRole('region', { name: 'References' });
  const dialog = page.getByRole('alertdialog');
  const pick = async (row: Locator, item: string, button: string) => {
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: item }).click();
    await dialog.getByRole('button', { name: button, exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  const main = lists.getByRole('treeitem', { name: 'Branch main' });
  await pick(main, 'Merge into fix-login', 'Merge');
  await main.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Merge into fix-login' }).click();
  await expect(dialog.getByRole('radio', { name: 'Default' })).toBeChecked();
  await dialog.getByRole('radio', { name: 'Squash' }).click();
  await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(dialog).toBeHidden();
  await pick(main, 'Rebase fix-login onto main', 'Rebase');
  await pick(main, 'Delete Branch...', 'Delete');
  await lists.getByRole('button', { name: 'Tags', exact: true }).click();
  await pick(lists.getByRole('treeitem', { name: /^v1\.2\.0/ }), 'Delete Tag...', 'Delete');
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  await pick(
    graph.locator('.graph-row').filter({ hasText: 'Show the branch in the header' }),
    'Delete Tag v1.2.0...',
    'Delete',
  );
  await expect(lists.getByRole('treeitem', { name: /^v0\.1\.0/ })).toContainText('not pushed');
  await expect(lists.getByRole('treeitem', { name: /^v1\.2\.0/ })).not.toContainText('not pushed');
  await expect(lists.getByRole('treeitem', { name: /^v1\.2\.0/ })).toContainText('Release 1.2');
  await graph.locator('.graph-ref[data-ref-name="v1.2.0"]').hover();
  await expect(page.getByRole('tooltip')).toHaveText('v1.2.0: Release 1.2');
  await lists.getByRole('treeitem', { name: /^v0\.1\.0/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Push Tag', exact: true }).click();
  await graph.locator('.graph-row').filter({ hasText: 'Show the branch in the header' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Push Tag v1.2.0' }).click();
  await pick(main, 'Create Worktree...', 'Create Worktree');
  await graph.locator('.graph-row').filter({ hasText: 'Show the branch in the header' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Create Worktree Here...' }).click();
  await dialog.getByRole('textbox').fill('wt-here');
  await dialog.getByRole('button', { name: 'Create Worktree', exact: true }).click();
  await expect(dialog).toBeHidden();
  await lists.getByRole('button', { name: 'Worktrees', exact: true }).click();
  await pick(lists.getByRole('treeitem', { name: /^feature\/search/ }), 'Remove Worktree...', 'Remove');
  await lists.getByRole('treeitem', { name: /^fix-login/ }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Remove Worktree...' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('treeitem', { name: 'Branch fix-login, current' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Delete Branch...' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Rename Branch...' }).click();
  await dialog.getByRole('textbox').fill('fix-signin');
  await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(dialog).toBeHidden();
  await lists.getByRole('button', { name: 'Remotes', exact: true }).click();
  await pick(
    lists.getByRole('treeitem', { name: 'Remote branch origin/release' }),
    'Delete Remote Branch...',
    'Delete',
  );
  expect(posts).toEqual([
    ['merge', { ref: 'main' }],
    ['merge', { ref: 'main', mode: 'squash' }],
    ['rebase', { ref: 'main' }],
    ['delete-branch', { name: 'main' }],
    ['delete-tag', { name: 'v1.2.0' }],
    ['delete-tag', { name: 'v1.2.0' }],
    ['push-tag', { name: 'v0.1.0' }],
    ['push-tag', { name: 'v1.2.0' }],
    ['worktree-add', { branch: 'main' }],
    ['worktree-add', { name: 'wt-here', at: expect.any(String) }],
    ['worktree-remove', { path: '/work/app-search' }],
    ['rename-branch', { from: 'fix-login', name: 'fix-signin' }],
    ['delete-remote-branch', { ref: 'origin/release' }],
  ]);
});

test('Delete Branch on an unmerged branch offers a force delete that names the lost commits', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/delete-branch',
    (r) => {
      const body = r.request().postDataJSON();
      posts.push(body);
      return body.force
        ? r.fulfill({ json: { ok: true } })
        : r.fulfill({ status: 409, json: { error: 'Branch main is not fully merged: 3 commits are only on it' } });
    },
  );
  await screens['source-control'](page);
  const dialog = page.getByRole('alertdialog');
  await page
    .getByRole('region', { name: 'References' })
    .getByRole('treeitem', { name: 'Branch main' })
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Branch...' }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toContainText('Delete main anyway?');
  await expect(dialog).toContainText('Its 3 unmerged commits are lost.');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(posts).toEqual([{ name: 'main' }, { name: 'main', force: true }]);
  await expect(page.locator('.bn-err')).toHaveCount(0);
});

test('Delete Gone Branches in the Branches header lists the gone branches and posts delete-gone', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/delete-gone',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true, deleted: ['feature/search'] } });
    },
  );
  await screens['source-control'](page);
  const lists = page.getByRole('region', { name: 'References' });
  const dialog = page.getByRole('alertdialog');
  await expect(lists.getByRole('treeitem', { name: 'Branch feature/search' })).toContainText('(gone)');
  await lists.getByRole('button', { name: 'Branches', exact: true }).hover();
  await lists.getByRole('button', { name: 'More' }).first().click();
  await page.getByRole('menuitem', { name: 'Delete Gone Branches...' }).click();
  await expect(dialog).toContainText('Delete 1 gone branch?');
  await expect(dialog).toContainText('feature/search');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(posts).toEqual([{}]);
});

test('Reflog lists HEAD moves, opens a dropped commit and creates a branch at it', async ({ page }, info) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/create-branch',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const lists = page.getByRole('region', { name: 'References' });
  await lists.getByRole('button', { name: 'Reflog', exact: true }).click();
  const dropped = lists.getByRole('treeitem', { name: 'Reflog HEAD@{1}' });
  await expect(lists.getByRole('treeitem', { name: 'Reflog HEAD@{0}' })).toContainText('rebase (finish)');
  await expect(dropped).toContainText('d0d0d0d');
  await dropped.scrollIntoViewIfNeeded();
  await dropped.click();
  await expect(lists.getByRole('region', { name: 'Commit details' })).toContainText('Cache the session token');
  await page.screenshot({ path: info.outputPath('reflog.png') });
  await lists
    .getByRole('region', { name: 'Commit details' })
    .getByRole('treeitem', { name: /^docs\/logo.png/ })
    .click();
  const sides = page.locator('.cd-image-sides img');
  await expect(sides).toHaveCount(2);
  await expect
    .poll(() => sides.evaluateAll((els) => els.map((e) => (e as HTMLImageElement).naturalWidth)))
    .toEqual([1, 1]);
  await page.screenshot({ path: info.outputPath('revision-image.png') });
  await dropped.click({ button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveText([
    'Copy SHA',
    'Create Branch Here...',
    'Reset Current Branch to Here...',
  ]);
  await page.getByRole('menuitem', { name: 'Create Branch Here...' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByPlaceholder('Branch name').fill('found');
  await dialog.getByRole('button', { name: 'Create branch' }).click();
  await expect(dialog).toBeHidden();
  expect(posts).toEqual([{ name: 'found', at: 'd0d0d0d'.padEnd(40, '0') }]);
});

test('Add Remote in the Remotes header and Remove Remote in a remote menu', async ({ page }) => {
  const posts: [string, unknown][] = [];
  await page.route(
    (u) => ['/api/git/remote-add', '/api/git/remote-remove'].includes(u.pathname),
    (r) => {
      posts.push([new URL(r.request().url()).pathname.slice(9), r.request().postDataJSON()]);
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const lists = page.getByRole('region', { name: 'References' });
  const dialog = page.getByRole('alertdialog');
  await lists.getByRole('button', { name: 'Remotes', exact: true }).click();
  await lists.getByRole('button', { name: 'Add Remote...' }).click();
  const add = dialog.getByRole('button', { name: 'Add Remote', exact: true });
  await expect(add).toBeDisabled();
  await dialog.getByPlaceholder('Name').fill('upstream');
  await expect(add).toBeDisabled();
  await dialog.getByPlaceholder('URL').fill('https://github.com/example/app.git');
  await add.click();
  await expect(dialog).toBeHidden();
  await lists.getByRole('treeitem', { name: /^origin/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove Remote...' }).click();
  await expect(dialog).toContainText('Remove remote origin?');
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(posts).toEqual([
    ['remote-add', { name: 'upstream', url: 'https://github.com/example/app.git' }],
    ['remote-remove', { name: 'origin' }],
  ]);
});

test('3000 tags and 2000 remote branches show 500 rows each and Show more adds 500', async ({ page }) => {
  await patchJson<{ tags: { name: string }[]; remotes: { name: string; branches: { name: string }[] }[] }>(
    page,
    '/api/git/refs',
    (refs) => {
      const tag = refs.tags[0];
      const remote = refs.remotes[0];
      const branch = remote.branches[0];
      remote.branches = Array.from({ length: 2000 }, (_, i) => ({ ...branch, name: `feature/b-${i}` }));
      refs.tags = Array.from({ length: 3000 }, (_, i) => ({ ...tag, name: `v9.${i}` }));
      return refs;
    },
  );
  await screens['source-control'](page);
  const lists = page.getByRole('region', { name: 'References' });
  await lists.getByRole('button', { name: 'Tags', exact: true }).click();
  await lists.getByRole('button', { name: 'Remotes', exact: true }).click();
  await expect(lists.getByRole('treeitem', { name: /^v9\.0/ })).toBeVisible();
  await expect(lists.getByRole('treeitem', { name: /^Remote branch / })).toHaveCount(500);
  await expect(lists.getByRole('treeitem', { name: /^v9\./ })).toHaveCount(500);
  await lists.getByRole('button', { name: 'Show 500 more of 2500' }).click();
  await expect(lists.getByRole('treeitem', { name: /^v9\./ })).toHaveCount(1000);
  await expect(lists.getByRole('button', { name: 'Show 500 more of 2000' }).first()).toBeVisible();
  await lists.getByRole('treeitem', { name: /^v9\.700/ }).click();
  await expect(page.getByRole('tree', { name: 'Commit graph' }).locator('.graph-row.selected')).toBeVisible();
});
