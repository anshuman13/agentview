import { expect, type Locator, type Page, test } from './test';
import { openExplorer, patchJson, screens } from './screens';

// The Source Control commit graph on the stub: columns, a merge, background stats and windowed paging.
test('the commit graph shows lanes, refs, author, subject, age, sha and changes', async ({ page }, info) => {
  await screens['source-control-graph'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  await expect(graph.locator('.graph-work')).toContainText('+2');
  const merge = graph.locator('.graph-row').filter({ hasText: 'Merge branch feature/search into main' });
  await expect(merge.locator('.graph-ref')).toHaveText(['main', 'origin/main', 'origin/fix-login#7']);
  await expect(merge.locator('.graph-sha')).toHaveText('e1e1e1e');
  await expect(merge.locator('.graph-age')).toHaveText('1d');
  await expect(merge.getByRole('img', { name: 'Linus' })).toHaveText('LI');
  const head = graph.locator('.graph-ref.head');
  await expect(head).toContainText('fix-login');
  await expect(head.locator('.graph-ab')).toHaveText('2');
  await expect(merge.locator('.graph-stat')).toContainText('+');
  await page.screenshot({ path: info.outputPath('graph.png') });
});

test('the commit graph pages in 1000 commits and keeps under 100 rows in the DOM', async ({ page }) => {
  await screens['source-control'](page);
  const box = page.locator('.graph-scroll');
  const last = page.getByRole('treeitem', { name: /^Change number 1,/ });
  await expect(page.locator('.graph-row').first()).toBeVisible();
  // Each scroll to the end loads the next page; the view stays where it was while the rows below it arrive.
  // 1000 commits and Working Changes, 22px rows.
  for (let height = await box.evaluate((el) => el.scrollHeight); height < 22_000; ) {
    const top = await box.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    await expect.poll(() => box.evaluate((el) => el.scrollHeight)).toBeGreaterThan(height);
    expect(await box.evaluate((el) => el.scrollTop)).toBe(top);
    height = await box.evaluate((el) => el.scrollHeight);
  }
  await box.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(last).toBeVisible();
  expect(await page.locator('.graph-row').count()).toBeLessThan(100);
});

test('the minimap shows commits per day and a click scrolls to that day', async ({ page }, info) => {
  await screens['source-control'](page);
  const head = page.locator('.sh').filter({ hasText: /^Commit graph/ });
  await head.hover();
  await head.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Show Minimap' }).click();
  const map = page.getByRole('button', { name: 'Commit minimap' });
  const view = map.locator('.graph-minimap-view');
  await expect(view).toBeVisible();
  const before = await view.boundingBox();
  const box = await map.boundingBox();
  if (!box || !before) throw new Error('no minimap');
  await map.click({ position: { x: box.width - 2, y: box.height / 2 } });
  // The oldest loaded day is next to the end of the rows, so the next page loads under the view and it stays put.
  const scroll = page.locator('.graph-scroll');
  await expect.poll(() => scroll.evaluate((el) => el.scrollHeight)).toBeGreaterThan(5000);
  const top = await scroll.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(3000);
  await expect.poll(async () => (await view.boundingBox())?.x ?? 0).toBeGreaterThan(before.x);
  expect(await scroll.evaluate((el) => el.scrollTop)).toBe(top);
  await page.screenshot({ path: info.outputPath('minimap.png') });
  expect(await page.evaluate(() => localStorage.getItem('agentview.graphMinimap'))).toBe('true');
});

test('Show Current Branch reloads the graph with the scope and keeps it', async ({ page }) => {
  await screens['source-control'](page);
  const head = page.locator('.sh').filter({ hasText: /^Commit graph/ });
  await head.hover();
  await head.getByRole('button', { name: 'More' }).click();
  const reload = page.waitForRequest(
    (r) => new URL(r.url()).pathname === '/api/git/graph' && new URL(r.url()).searchParams.get('scope') === 'current',
  );
  await page.getByRole('menuitem', { name: 'Show Current Branch' }).click();
  await reload;
  expect(await page.evaluate(() => localStorage.getItem('agentview.graphScope'))).toBe('"current"');
  await head.hover();
  await head.getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('menuitem', { name: 'Show Current Branch' }).locator('.codicon-check')).toBeVisible();
});

test('Hide Branch on a ref label leaves the graph until Show Hidden Refs', async ({ page }) => {
  await screens['source-control'](page);
  const graphUrl = (r: { url: () => string }) => new URL(r.url());
  const label = page.locator('.graph-row .graph-ref').filter({ hasText: 'feature/search' });
  await label.click({ button: 'right' });
  await expect(page.getByRole('menuitem').first()).toHaveText('Checkout');
  const hidden = page.waitForRequest(
    (r) =>
      graphUrl(r).pathname === '/api/git/graph' &&
      graphUrl(r).searchParams.getAll('hide').join() === 'refs/heads/feature/search',
  );
  await page.getByRole('menuitem', { name: 'Hide Branch' }).click();
  await hidden;
  expect(await page.evaluate(() => localStorage.getItem('agentview.graphHidden'))).toContain(
    '["refs/heads/feature/search"]',
  );
  const head = page.locator('.sh').filter({ hasText: /^Commit graph/ });
  await head.hover();
  await head.getByRole('button', { name: 'More' }).click();
  const shown = page.waitForRequest(
    (r) => graphUrl(r).pathname === '/api/git/graph' && !graphUrl(r).searchParams.has('hide'),
  );
  await page.getByRole('menuitem', { name: 'Show Hidden Refs (1)' }).click();
  await shown;
});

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
    await expect(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
      await expect(palette).toBeVisible({ timeout: 500 });
    }).toPass();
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
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible({ timeout: 500 });
  }).toPass();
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

test('commit search swaps the graph for matches and Esc brings it back', async ({ page }, info) => {
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  const box = page.getByRole('searchbox', { name: /Search commits/ });
  await box.fill('SEARCH');
  await expect(graph.locator('.graph-row')).toHaveCount(3);
  await expect(graph.locator('.graph-lanes')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('search.png') });
  await box.fill('author:grace');
  await expect(graph.locator('.graph-row').first()).toContainText('Add a test');
  await box.fill('sha:e1e1');
  await expect(graph.locator('.graph-row')).toHaveCount(1);
  await box.fill('nothing like this');
  await expect(page.getByText('No commits match')).toBeVisible();
  await box.press('Escape');
  await expect(graph.locator('.graph-work')).toBeVisible();
  await expect(graph.locator('.graph-lanes').first()).toBeVisible();
});

test('Highlight search keeps the graph, tints matches and steps through them', async ({ page }, info) => {
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  const box = page.getByRole('searchbox', { name: /Search commits/ });
  await page.getByRole('radio', { name: 'Highlight' }).click();
  await box.fill('SEARCH');
  await expect(graph.locator('.graph-row-match')).toHaveCount(3);
  await expect(graph.locator('.graph-lanes').first()).toBeVisible();
  await expect(graph.locator('.graph-row-dim').first()).toBeVisible();
  await box.press('Enter');
  const first = graph.locator('.graph-row-match').first();
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.graph-search-count')).toHaveText('1 of 3');
  await page.getByRole('button', { name: 'Next match' }).click();
  await expect(page.locator('.graph-search-count')).toHaveText('2 of 3');
  await box.press('Shift+Enter');
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await page.screenshot({ path: info.outputPath('highlight.png') });
  await page.getByRole('radio', { name: 'Filter' }).click();
  await expect(graph.locator('.graph-lanes')).toHaveCount(0);
});

test('Show in Graph leaves the search and pages the graph to the result', async ({ page }) => {
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  const box = page.getByRole('searchbox', { name: /Search commits/ });
  await box.fill('sha:a000993');
  const hit = graph.locator('.graph-row').filter({ hasText: 'a000993' });
  await expect(graph.locator('.graph-row')).toHaveCount(1);
  await hit.click({ button: 'right' });
  await expect(page.getByRole('menuitem').first()).toHaveText('Show in Graph');
  await page.getByRole('menuitem', { name: 'Show in Graph' }).click();
  await expect(box).toHaveValue('');
  await expect(graph.locator('.graph-lanes').first()).toBeVisible();
  await expect(hit).toBeInViewport();
  await expect(hit).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: 'Commit details' })).toBeVisible();
  await hit.click({ button: 'right' });
  await expect(page.getByRole('menuitem').first()).toHaveText('Open All Changes');
});

test('Jump to HEAD scrolls back to the HEAD commit and picks it', async ({ page }) => {
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  const scroll = page.locator('.graph-scroll');
  await expect(graph.locator('.graph-row').first()).toBeVisible();
  await scroll.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await scroll.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const head = graph.locator('.graph-row').filter({ has: page.locator('.graph-ref.head') });
  await expect(head).toHaveCount(0);
  const header = page.locator('.sh').filter({ hasText: /^Commit graph/ });
  await header.hover();
  await header.getByRole('button', { name: 'Jump to HEAD' }).click();
  await expect(head).toBeInViewport();
  await expect(head).toHaveAttribute('aria-selected', 'true');
});

test('a picked commit shows its details and a file opens its diff at that commit', async ({ page }, info) => {
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  await graph.locator('.graph-row').filter({ hasText: 'Keep the user signed in' }).click();
  const details = page.getByRole('region', { name: 'Commit details' });
  await expect(details).toContainText('The session now lasts an hour');
  await expect(details.locator('.graph-sha')).toHaveText('abc1234');
  await expect(details.getByLabel('Co-authors')).toHaveCount(1);
  await expect(details.getByRole('treeitem')).toHaveCount(3);
  await expect(graph.locator('.graph-row').filter({ hasText: 'Add a test' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('details.png') });
  await details.getByRole('treeitem', { name: /^src\/login.ts/ }).click();
  await expect(page.locator('.cd-crumbs')).toContainText('login.ts (abc1234)');
  await expect(page.locator('.cm-deletedChunk, .cm-deletedLine').first()).toContainText('SESSION_MINUTES = 15');
  await page.screenshot({ path: info.outputPath('revision.png') });
});

test('Browse Files at Revision lists the tree and opens a file as it was', async ({ page }, info) => {
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  await graph.locator('.graph-row').filter({ hasText: 'Add a test' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Browse Files at Revision...' }).click();
  const pick = page.getByRole('dialog', { name: 'Files at def5678' });
  await expect(pick.getByRole('option')).toHaveText(['README.md', 'src/login.ts', 'src/old-auth.ts']);
  await page.keyboard.type('old');
  await page.screenshot({ path: info.outputPath('browse.png') });
  await page.keyboard.press('Enter');
  await expect(pick).toHaveCount(0);
  await expect(page.getByRole('tablist', { name: 'Editor' }).getByRole('tab', { name: /^old-auth\.ts\b/ })).toHaveCount(
    1,
  );
  await expect(page.locator('.cd-crumbs')).toContainText('old-auth.ts (def5678)');
});

test('Open All Changes opens a tab per file of a commit with its diff', async ({ page }, info) => {
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  const strip = page.getByRole('tablist', { name: 'Editor' });
  const tab = (name: string) => strip.getByRole('tab', { name: new RegExp(`^${name.replace(/\./g, '\\.')}\\b`) });
  await graph.locator('.graph-row').filter({ hasText: 'Add a test' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open All Changes' }).click();
  for (const name of ['login.ts', 'login.test.ts', 'session.ts']) await expect(tab(name)).toHaveCount(1);
  await expect(page.locator('.cd-crumbs')).toContainText('login.ts (def5678)');
  await tab('session.ts').click();
  await expect(page.locator('.cd-crumbs')).toContainText('session.ts (def5678)');
  await graph.locator('.graph-row').filter({ hasText: 'Keep the user signed in' }).click();
  const details = page.getByRole('region', { name: 'Commit details' });
  await details.getByRole('button', { name: 'Open All Changes' }).click();
  await expect(page.locator('.cd-crumbs')).toContainText('login.ts (abc1234)');
  await expect(page.locator('.cm-deletedChunk, .cm-deletedLine').first()).toContainText('SESSION_MINUTES = 15');
  await page.screenshot({ path: info.outputPath('open-all.png') });
});

test("a commit's file diff blames the new side at that commit", async ({ page }) => {
  const [a, b] = ['abc1234'.padEnd(40, '0'), 'e1e1e1e'.padEnd(40, '0')];
  const commit = (author: string) => ({ author, email: `${author}@x`, at: Date.now() - 86_400_000, subject: 's' });
  await page.route(
    (u) => u.pathname === '/api/git/blame',
    (r) =>
      r.fulfill({
        json: {
          hunks: [
            { hash: b, start: 1, count: 10, orig: 1 },
            { hash: a, start: 11, count: 1, orig: 11 },
            { hash: b, start: 12, count: 19, orig: 12 },
          ],
          commits: { [a]: commit('Ada'), [b]: commit('Linus') },
          me: 'nobody@x',
        },
      }),
  );
  await screens['source-control'](page);
  await page
    .getByRole('tree', { name: 'Commit graph' })
    .locator('.graph-row')
    .filter({ hasText: 'Keep the user signed in' })
    .click();
  const blamed = page.waitForRequest(
    (r) =>
      r.url().includes('/api/git/blame') && new URL(r.url()).searchParams.get('rev')?.startsWith('abc1234') === true,
  );
  await page
    .getByRole('region', { name: 'Commit details' })
    .getByRole('treeitem', { name: /^src\/login.ts/ })
    .click();
  await blamed;
  const pane = page.locator('.cd-pane');
  await pane.getByRole('button', { name: 'Blame gutter' }).click();
  const gutter = pane.locator('.cm-blame-gutter');
  await expect(gutter).toContainText('AD 1d');
  await expect(gutter).toContainText('LI 1d');
  await pane.getByRole('button', { name: 'Show the change side by side' }).click();
  await expect(pane.locator('.cm-merge-b .cm-blame-gutter')).toContainText('AD 1d');
  await expect(pane.locator('.cm-merge-a .cm-blame-gutter')).toHaveCount(0);
  await pane.getByRole('button', { name: 'Blame gutter' }).click();
});

test('a revision diff steps to the older and newer commit of the file', async ({ page }, info) => {
  await screens['source-control'](page);
  await page
    .getByRole('tree', { name: 'Commit graph' })
    .locator('.graph-row')
    .filter({ hasText: 'Keep the user signed in' })
    .click();
  await page
    .getByRole('region', { name: 'Commit details' })
    .getByRole('treeitem', { name: /^src\/login.ts/ })
    .click();
  const crumbs = page.locator('.cd-crumbs');
  const older = page.getByRole('button', { name: 'Open Previous Revision' });
  const newer = page.getByRole('button', { name: 'Open Next Revision' });
  await expect(crumbs).toContainText('login.ts (abc1234)');
  await older.click();
  await expect(crumbs).toContainText('login.ts (b2b2b2b)');
  await older.click();
  await expect(crumbs).toContainText('login.ts (b1b1b1b)');
  await expect(older).toBeDisabled();
  await page.screenshot({ path: info.outputPath('revision-step.png') });
  await newer.click();
  await expect(crumbs).toContainText('login.ts (b2b2b2b)');
  await newer.click();
  await expect(crumbs).toContainText('login.ts (abc1234)');
  await newer.click();
  await expect(crumbs).not.toContainText('(');
  await expect(newer).toHaveCount(0);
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

test('a commit file menu opens it against the working file and at the revision', async ({ page }, info) => {
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  await graph.locator('.graph-row').filter({ hasText: 'Keep the user signed in' }).click();
  const details = page.getByRole('region', { name: 'Commit details' });
  const file = details.getByRole('treeitem', { name: /^src\/login.ts/ });
  await file.click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Open Changes',
    'Open Changes with Working File',
    'Open File at Revision',
    'Open File',
    'Restore File at This Revision...',
    'Open File on GitHub',
    'File History',
    'Copy Path',
  ]);
  await page.screenshot({ path: info.outputPath('file-menu.png') });
  const posts: { hash: string; path: string }[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/restore-file',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await menu.getByRole('menuitem', { name: 'Restore File at This Revision...' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Restore src/login.ts from abc1234?');
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect.poll(() => posts).toHaveLength(1);
  expect(posts[0].path).toBe('src/login.ts');
  expect(posts[0].hash.startsWith('abc1234')).toBe(true);
  await file.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Open Changes with Working File' }).click();
  await expect(page.locator('.cd-crumbs')).toContainText('login.ts (abc1234 vs working tree)');
  await expect(page.locator('.cm-deletedChunk, .cm-deletedLine').first()).toContainText('SESSION_MINUTES = 60');
  await page.screenshot({ path: info.outputPath('with-working.png') });
  await file.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open File at Revision' }).click();
  await expect(page.locator('.cd-crumbs')).toContainText('login.ts (abc1234)');
  await expect(page.locator('.cm-content')).toContainText('SESSION_MINUTES = 60');
  await expect(page.locator('.cm-content')).toHaveAttribute('aria-readonly', 'true');
  await expect(page.locator('.cm-deletedChunk, .cm-deletedLine')).toHaveCount(0);
});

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

test('a commit menu offers copy, GitHub, branch, tag, cherry-pick, revert and compare', async ({ page }) => {
  await screens['source-control'](page);
  const row = page.getByRole('tree', { name: 'Commit graph' }).locator('.graph-row').filter({ hasText: 'Add a test' });
  await row.click({ button: 'right' });
  const items = page.getByRole('menuitem');
  await expect(items).toHaveText([
    'Open All Changes',
    'Browse Files at Revision...',
    'Copy SHA',
    'Copy Message',
    'Copy Changes (Patch)',
    'Open on GitHub',
    'Checkout (Detached)...',
    'Create Branch Here...',
    'Create Tag Here...',
    'Create Worktree Here...',
    'Push to Here...',
    'Cherry-pick Commit',
    'Revert Commit',
    'Reword...',
    'Edit Commit...',
    'Move Later',
    'Drop Commit...',
    'Reset Current Branch to Here...',
    'Compare with HEAD',
    'Compare with...',
    'Compare with Working Tree',
  ]);
  await items.filter({ hasText: 'Checkout (Detached)' }).click();
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/checkout',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('HEAD is detached');
  await dialog.getByRole('button', { name: 'Checkout' }).click();
  await expect.poll(() => posts).toEqual([{ ref: 'def5678'.padEnd(40, '0') }]);
  await page.route(
    (u) => u.pathname === '/api/git/reset',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await row.click({ button: 'right' });
  await items.filter({ hasText: 'Reset Current Branch' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Mixed Reset' }).click();
  await expect.poll(() => posts).toHaveLength(2);
  expect(posts[1]).toEqual({ mode: 'mixed', hash: 'def5678'.padEnd(40, '0') });
  await row.click({ button: 'right' });
  await items.filter({ hasText: 'Create Branch Here' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Create branch at def5678');
});

test('selected commits offer Compare Selected and Cherry-Pick Selected', async ({ page }) => {
  // HEAD moved to "Start the search box", so the two newest commits are off its history.
  type Page = { commits: { hash: string; refs: { kind: string }[] }[] };
  await patchJson<Page>(page, '/api/git/graph', (json) => ({
    ...json,
    commits: json.commits.map((c) => ({
      ...c,
      refs: c.hash.startsWith('b1b1b1b')
        ? [{ name: 'feature/search', kind: 'head' }]
        : c.refs.filter((r) => r.kind !== 'head'),
    })),
  }));
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/cherry-pick',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  const row = (text: string) => graph.locator('.graph-row').filter({ hasText: text });
  const items = page.getByRole('menuitem');
  await row('Add a test').click();
  await row('Keep the user signed in').click({ modifiers: ['ControlOrMeta'] });
  await expect(graph.locator('.graph-row[aria-selected="true"]')).toHaveCount(2);
  await row('Add a test').click({ button: 'right' });
  await expect(items.filter({ hasText: 'Selected' })).toHaveText(['Cherry-Pick Selected (2)...', 'Compare Selected']);
  await items.filter({ hasText: 'Cherry-Pick Selected' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cherry-pick' }).click();
  await expect.poll(() => posts).toEqual([{ hashes: ['abc1234'.padEnd(40, '0'), 'def5678'.padEnd(40, '0')] }]);

  await row('Add a test').click({ button: 'right' });
  await items.filter({ hasText: 'Compare Selected' }).click();
  const compare = page.getByRole('region', { name: 'Compare' });
  await expect(compare.locator('.graph-compare-bar .bt')).toHaveText(['def5678', 'abc1234']);

  // Shift+Down adds the next row, a stash: three selected, the stash left out of Cherry-Pick Selected.
  await row('Add a test').focus();
  await page.keyboard.press('Shift+ArrowDown');
  await expect(graph.locator('.graph-row[aria-selected="true"]')).toHaveCount(3);
  await row('Add a test').click({ button: 'right' });
  await expect(items.filter({ hasText: 'Selected' })).toHaveText(['Cherry-Pick Selected (2)...']);
  await page.keyboard.press('Escape');
  await row('Add a test').click();
  await expect(graph.locator('.graph-row[aria-selected="true"]')).toHaveCount(1);
});

test('Rebase Current Branch onto Here shows off HEAD history and posts the hash', async ({ page }) => {
  // HEAD moved to "Start the search box", so the two newest commits are off its history.
  type Page = { commits: { hash: string; refs: { kind: string }[] }[] };
  await patchJson<Page>(page, '/api/git/graph', (json) => ({
    ...json,
    commits: json.commits.map((c) => ({
      ...c,
      refs: c.hash.startsWith('b1b1b1b')
        ? [{ name: 'feature/search', kind: 'head' }]
        : c.refs.filter((r) => r.kind !== 'head'),
    })),
  }));
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/rebase',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  const row = (text: string) => graph.locator('.graph-row').filter({ hasText: text });
  const item = page.getByRole('menuitem', { name: 'Rebase Current Branch onto Here...' });
  await row('Start the search box').click({ button: 'right' });
  await expect(item).toHaveCount(0);
  await page.keyboard.press('Escape');

  await row('Add a test').click({ button: 'right' });
  await item.click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Rebase feature/search onto def5678?');
  await expect(dialog).toContainText('Force Push');
  await dialog.getByRole('button', { name: 'Rebase' }).click();
  await expect.poll(() => posts).toEqual([{ ref: 'def5678'.padEnd(40, '0') }]);
});

test('Squash Selected shows on unpushed commits in a row and posts their hashes', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/rewrite',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  const row = (text: string) => graph.locator('.graph-row').filter({ hasText: text });
  const items = page.getByRole('menuitem');
  await row('Keep the user signed in').click();
  await row('Add a test').click({ modifiers: ['ControlOrMeta'] });
  await row('Add a test').click({ button: 'right' });
  await expect(items.filter({ hasText: 'Squash Selected' })).toHaveText('Squash Selected (2)...');
  await items.filter({ hasText: 'Squash Selected' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Squash 2 commits?');
  await dialog.getByRole('button', { name: 'Squash' }).click();
  await expect
    .poll(() => posts)
    .toEqual([{ op: 'squash', hashes: ['abc1234'.padEnd(40, '0'), 'def5678'.padEnd(40, '0')] }]);

  // A pushed commit in the selection leaves it out.
  await row('Merge branch feature/search').click({ modifiers: ['ControlOrMeta'] });
  await row('Add a test').click({ button: 'right' });
  await expect(items.filter({ hasText: 'Squash Selected' })).toHaveCount(0);
});

test('Revert Selected shows on commits of HEAD and posts their hashes', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/revert-commit',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  const row = (text: string) => graph.locator('.graph-row').filter({ hasText: text });
  const items = page.getByRole('menuitem');
  await row('Keep the user signed in').click();
  await row('Merge branch feature/search').click({ modifiers: ['ControlOrMeta'] });
  await row('Keep the user signed in').click({ button: 'right' });
  await expect(items.filter({ hasText: 'Revert Selected' })).toHaveText('Revert Selected (2)...');
  await items.filter({ hasText: 'Revert Selected' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Revert 2 commits?');
  await dialog.getByRole('button', { name: 'Revert' }).click();
  await expect.poll(() => posts).toHaveLength(1);
  expect((posts[0] as { hashes: string[] }).hashes).toHaveLength(2);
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

test('Push to Here shows on unpushed HEAD commits and posts push-to', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/push-to',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  const items = page.getByRole('menuitem');
  await graph.locator('.graph-row').filter({ hasText: 'Show the branch in the header' }).click({ button: 'right' });
  await expect(items.filter({ hasText: 'Push to Here' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await graph.locator('.graph-row').filter({ hasText: 'Keep the user signed in' }).click({ button: 'right' });
  await items.filter({ hasText: 'Push to Here...' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Push 2 commits to origin/fix-login?');
  await page.keyboard.press('Escape');

  await graph.locator('.graph-row').filter({ hasText: 'Add a test' }).click({ button: 'right' });
  await items.filter({ hasText: 'Push to Here...' }).click();
  await expect(dialog).toContainText('Push 1 commit to origin/fix-login?');
  await dialog.getByRole('button', { name: 'Push' }).click();
  await expect.poll(() => posts).toEqual([{ hash: 'def5678'.padEnd(40, '0') }]);
});

test('Squash, Reword, Move and Drop Commit show on unpushed commits and post rewrite', async ({ page }) => {
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === '/api/git/rewrite',
    (r) => {
      posts.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    },
  );
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  const items = page.getByRole('menuitem');
  await graph.locator('.graph-row').filter({ hasText: 'Merge branch feature/search' }).click({ button: 'right' });
  await expect(items.filter({ hasText: 'Reword' })).toHaveCount(0);
  await expect(items.filter({ hasText: 'Drop Commit' })).toHaveCount(0);
  await expect(items.filter({ hasText: 'Squash into Parent' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // def5678's parent is pushed: Reword only.
  const test = graph.locator('.graph-row').filter({ hasText: 'Add a test' });
  await test.click({ button: 'right' });
  await expect(items.filter({ hasText: 'Squash into Parent' })).toHaveCount(0);
  await expect(items.filter({ hasText: 'Move Earlier' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  const headRow = graph.locator('.graph-row').filter({ hasText: 'Keep the user signed in' });
  await headRow.click({ button: 'right' });
  await items.filter({ hasText: 'Squash into Parent...' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Squash' }).click();
  await expect.poll(() => posts).toEqual([{ op: 'squash', hash: 'abc1234'.padEnd(40, '0') }]);

  await headRow.click({ button: 'right' });
  await items.filter({ hasText: 'Reword...' }).click();
  const dialog = page.getByRole('alertdialog');
  const box = dialog.getByRole('textbox');
  await expect(box).toHaveValue('Keep the user signed in for an hour after login');
  await box.fill('Keep users signed in');
  await dialog.getByRole('button', { name: 'Reword' }).click();
  await expect.poll(() => posts).toHaveLength(2);
  expect(posts[1]).toMatchObject({
    op: 'reword',
    message: expect.stringMatching(/^Keep users signed in\n\nThe session/),
  });

  await test.click({ button: 'right' });
  await items.filter({ hasText: 'Drop Commit...' }).click();
  await expect(dialog).toContainText('Add a test');
  await dialog.getByRole('button', { name: 'Drop Commit' }).click();
  await expect.poll(() => posts).toHaveLength(3);
  expect(posts[2]).toEqual({ op: 'drop', hash: expect.stringMatching(/^def5678/) });

  // Move Later on def5678 swaps its child abc1234 with it; Move Earlier on abc1234 posts the same swap.
  await test.click({ button: 'right' });
  await items.filter({ hasText: 'Move Later' }).click();
  await headRow.click({ button: 'right' });
  await expect(items.filter({ hasText: 'Move Later' })).toHaveCount(0);
  await items.filter({ hasText: 'Move Earlier' }).click();
  await expect.poll(() => posts).toHaveLength(5);
  expect(posts.slice(3)).toEqual([
    { op: 'swap', hash: 'abc1234'.padEnd(40, '0') },
    { op: 'swap', hash: 'abc1234'.padEnd(40, '0') },
  ]);

  await headRow.click({ button: 'right' });
  await items.filter({ hasText: 'Fixup into Parent...' }).click();
  await expect(dialog).toContainText("the parent's message");
  await dialog.getByRole('button', { name: 'Fixup' }).click();
  await expect.poll(() => posts).toHaveLength(6);
  expect(posts[5]).toEqual({ op: 'fixup', hash: 'abc1234'.padEnd(40, '0') });

  await headRow.click({ button: 'right' });
  await items.filter({ hasText: 'Edit Commit...' }).click();
  await expect(dialog).toContainText('then Continue');
  await dialog.getByRole('button', { name: 'Edit Commit' }).click();
  await expect.poll(() => posts).toHaveLength(7);
  expect(posts[6]).toEqual({ op: 'edit', hash: 'abc1234'.padEnd(40, '0') });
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

test('keys move through the graph, open details and a file, and the commit menu', async ({ page }, info) => {
  await screens['source-control'](page);
  const graph = page.getByRole('tree', { name: 'Commit graph' });
  const row = graph.locator('.graph-row').filter({ hasText: 'Keep the user signed in' });
  await expect(row).toBeVisible();
  const work = graph.locator('.graph-work');
  await work.focus();
  await expect(work).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(row).toBeFocused();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  const details = page.getByRole('region', { name: 'Commit details' });
  await expect(details.getByRole('treeitem')).toHaveCount(3);
  await page.keyboard.press('ArrowRight');
  await expect(details.getByRole('treeitem').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(details.getByRole('treeitem').nth(1)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(row).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menuitem').first()).toHaveText('Open All Changes');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.locator('.cd-crumbs')).toContainText('(abc1234)');
  await page.screenshot({ path: info.outputPath('keys.png') });
  await graph.locator('.graph-row').filter({ hasText: 'Add a test' }).focus();
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox', { name: /Search commits/ })).toBeFocused();
});

// Editor blame: inline text on the cursor line, the gutter with an age tint, the hover card and Open commit.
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
  await error.getByRole('button', { name: 'Pull with merge' }).click();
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
  await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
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

test('blame card, file menu and branch rows open GitHub', async ({ page }) => {
  await routeBlame(page);
  await page.addInitScript(() => {
    const w = window as unknown as { opened: string[] };
    w.opened = [];
    window.open = (url) => {
      w.opened.push(String(url));
      return null;
    };
  });
  const opened = () => page.evaluate(() => (window as unknown as { opened: string[] }).opened.at(-1));
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const pane = page.locator('.cd-pane');
  await pane.locator('.cm-content').getByText('line6 = 6').click();
  await pane.locator('.cm-blame-inline').hover();
  await page.locator('.blame-card').getByRole('button', { name: 'Open Line on GitHub' }).click();
  expect(await opened()).toBe(`https://github.com/o/r/blob/abc1234${'0'.repeat(33)}/server/src/session/compact.ts#L21`);

  await screens['source-control'](page);
  await page
    .getByRole('tree', { name: 'Commit graph' })
    .locator('.graph-row')
    .filter({ hasText: 'Keep the user signed in' })
    .click();
  const details = page.getByRole('region', { name: 'Commit details' });
  await details.getByRole('treeitem', { name: /^src\/login.ts/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open File on GitHub' }).click();
  expect(await opened()).toMatch(/^https:\/\/github\.com\/o\/r\/blob\/abc1234\w*\/src\/login\.ts$/);

  const lists = page.getByRole('region', { name: 'References' });
  await lists.getByRole('treeitem', { name: 'Branch fix-login, current' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open Branch on GitHub' }).click();
  expect(await opened()).toBe('https://github.com/o/r/tree/fix-login');
  await lists.getByRole('treeitem', { name: 'Branch fix-login, current' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Create Pull Request on GitHub' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Open Pull Request #7' }).click();
  expect(await opened()).toBe('https://github.com/o/r/pull/7');
  await lists.getByRole('treeitem', { name: 'Branch main' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Create Pull Request on GitHub' }).click();
  expect(await opened()).toBe('https://github.com/o/r/compare/main...main?expand=1');
  await lists
    .getByRole('treeitem', { name: 'Branch fix-login, current' })
    .getByRole('link', { name: 'Pull request #7' })
    .click();
  expect(await opened()).toBe('https://github.com/o/r/pull/7');
  await expect(lists.getByRole('treeitem', { name: 'Branch main' }).getByRole('link')).toHaveCount(0);
  const head = page.getByRole('tree', { name: 'Commit graph' }).locator('.graph-ref.head');
  await expect(head.getByRole('link', { name: 'Pull request #7' })).toBeVisible();
  await expect(page.getByRole('tree', { name: 'Commit graph' }).locator('.pr-chip')).toHaveCount(2);
  await head.getByRole('link', { name: 'Pull request #7' }).click();
  expect(await opened()).toBe('https://github.com/o/r/pull/7');
  await lists.getByRole('treeitem', { name: 'Branch feature/search' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Open Branch on GitHub' })).toHaveCount(0);
});

test('issue numbers in subjects link to GitHub and a squash subject opens its pull request', async ({ page }) => {
  await page.addInitScript(() => {
    window.open = (url) => {
      (window as unknown as { opened: string }).opened = String(url);
      return null;
    };
  });
  const opened = () => page.evaluate(() => (window as unknown as { opened?: string }).opened);
  await screens['source-control'](page);
  const row = page
    .getByRole('tree', { name: 'Commit graph' })
    .locator('.graph-row')
    .filter({ hasText: 'Search by author' });
  await row.getByRole('link', { name: '#12' }).click();
  expect(await opened()).toBe('https://github.com/o/r/issues/12');
  await expect(row).toHaveAttribute('aria-selected', 'false');
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open Pull Request' }).click();
  expect(await opened()).toBe('https://github.com/o/r/pull/12');
  await row.click();
  await expect(
    page
      .getByRole('region', { name: 'Commit details' })
      .locator('.graph-details-subject')
      .getByRole('link', { name: '#12' }),
  ).toHaveAttribute('href', 'https://github.com/o/r/issues/12');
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
  await folder.getByRole('button', { name: 'Folder history' }).hover();
  await folder.getByRole('button', { name: 'Show history of the open file' }).click();
  await expect(page.getByRole('region', { name: 'File history' }).locator('.graph-history-of')).toHaveText(
    'compaction.ts',
  );
});

test('line history from the blame card, then file history and a compare', async ({ page }, info) => {
  await routeBlame(page);
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="server/src/session/compaction.ts"]').click();
  const pane = page.locator('.cd-pane');
  await pane.locator('.cm-content').getByText('line6 = 6').click();
  await pane.locator('.cm-blame-inline').hover();
  await page.locator('.blame-card').getByRole('button', { name: 'Line history' }).click();
  const lines = page.getByRole('region', { name: 'Line history' });
  await expect(lines.locator('.graph-history-of')).toHaveText('compaction.ts:7');
  await expect(lines.locator('.graph-row')).toHaveCount(1);
  await lines.locator('.graph-row').click();
  await expect(lines.getByRole('region', { name: 'Commit details' })).toContainText('The session now lasts an hour');
  await page.screenshot({ path: info.outputPath('line-history.png') });
  await lines.getByRole('button', { name: 'Line history' }).hover();
  await lines.getByRole('button', { name: 'Show history of the open file' }).click();
  const file = page.getByRole('region', { name: 'File history' });
  await expect(file.locator('.graph-row')).toHaveCount(3);

  const row = page.getByRole('tree', { name: 'Commit graph' }).locator('.graph-row').filter({ hasText: 'Add a test' });
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Compare with...' }).click();
  await page.getByRole('option', { name: /^main/ }).click();
  const compare = page.getByRole('region', { name: 'Compare' });
  await expect(compare.getByRole('button', { name: 'main' })).toBeVisible();
  await expect(compare.getByRole('button', { name: 'def5678' })).toBeVisible();
  await expect(compare.locator('.scm-commit-row')).toContainText('Add a test');
  await compare.getByRole('radio', { name: 'a...b' }).click();
  await compare.getByRole('button', { name: 'Swap sides' }).click();
  await expect(compare.locator('.graph-compare-bar .bt').first()).toHaveText('def5678');
  await compare.screenshot({ path: info.outputPath('compare.png') });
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
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
    await expect(palette).toBeVisible({ timeout: 500 });
  }).toPass();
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
