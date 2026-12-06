import { expect, test } from './test';

// Overview puts now first: Up next is in the first screen and the morning brief folds below Today.

const morning = new Date();
morning.setHours(9, 40, 0, 0);
const day = new Date(morning).setHours(0, 0, 0, 0);
const row = (table: string, id: string, fields: Record<string, unknown>) => ({ table, id, profile: 'work', updated_at: day, version: 1, deleted: false, field_times: {}, fields });
const changes = [
  row('items', 't1', { title: 'Review vendor contract draft', status: 'open', at: day + 11 * 3_600_000 }),
  row('items', 't2', { title: 'Send release notes', status: 'open', at: day + 15 * 3_600_000 }),
  row('items', 't3', { title: 'Sort travel receipts', status: 'open' }),
  ...['Approve the Q1 budget', 'Confirm offsite venue', 'Answer the API limit question', 'Review onboarding doc'].map((title, i) =>
    row('items', `a${i}`, { title, status: 'suggested', source: 'slack', people: 'Ada', at: day + (8 + i) * 600_000 })),
  row('briefs', 'b1', { kind: 'morning', text: '4 meetings and 6 tasks today', from_at: day, rows: JSON.stringify([{ section: 'meetings', title: 'Platform weekly', meta: '10:00' }]) }),
];

const origins = [
  ...changes,
  row('meetings', 'm9', { title: 'AI training next steps', starts_at: day - 86_400_000 + 10 * 3_600_000, ends_at: day - 86_400_000 + 11 * 3_600_000 }),
  row('items', 'o1', { title: 'Share the outline of the two sessions', status: 'open', meeting_id: 'm9', source: 'action' }),
  row('items', 'o2', { title: 'Send the eval numbers', status: 'open', source: 'slack', people: 'Jorinde Stavseng · DM', priority: 3 }),
];

for (const scheme of ['light', 'dark'] as const) {
  test(`Overview now first in ${scheme}`, async ({ page }, info) => {
    await page.clock.install({ time: morning });
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    await page.getByRole('treeitem', { name: 'Overview', exact: true }).first().click();
    const upNext = page.getByText('Up next', { exact: true }).first();
    await expect(upNext).toBeInViewport();
    const brief = page.getByRole('button', { name: /Morning brief/ });
    await expect(brief).toHaveAttribute('aria-expanded', 'true');
    expect((await upNext.boundingBox())!.y).toBeLessThan((await brief.boundingBox())!.y);
    await expect(page.getByText('1 without a date')).toBeVisible();
    await expect(page.getByText('Approve the Q1 budget')).toBeVisible();
    await expect(page.getByText('Review onboarding doc')).toHaveCount(0);
    await expect(page.getByText('1 more', { exact: true })).toBeVisible();
    await expect(page.getByText('Sort travel receipts')).toHaveCount(0);
    await expect(page.getByText('Today', { exact: true }).last()).toBeInViewport();
    await expect(page.getByText('4 meetings and 6 tasks today')).toBeVisible();
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`overview-${scheme}.png`) });
    await brief.click();
    await expect(brief).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText('4 meetings and 6 tasks today')).toHaveCount(0);
  });

  test(`Tasks No date section with origins in ${scheme}`, async ({ page }, info) => {
    await page.clock.install({ time: morning });
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: origins } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    await page.getByRole('treeitem', { name: 'Overview', exact: true }).first().click();
    await page.getByText('3 without a date').click();
    const nodate = page.locator('#tasks-nodate');
    await expect(nodate).toBeInViewport();
    await expect(nodate.getByText('No date')).toBeVisible();
    await expect(nodate.getByText('Sort travel receipts')).toBeVisible();
    await expect(nodate.getByText('AI training next steps')).toBeVisible();
    await expect(nodate.getByText('High · Slack · Jorinde Stavseng')).toBeVisible();
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`tasks-nodate-${scheme}.png`) });
  });
}

const unassigned = [
  ...changes,
  row('meetings', 'm1', { title: 'Strategy day', starts_at: day - 2 * 86_400_000 + 10 * 3_600_000, ends_at: day - 2 * 86_400_000 + 11 * 3_600_000 }),
  row('meetings', 'm2', { title: 'Mgmt training', starts_at: day - 9 * 86_400_000 + 10 * 3_600_000, ends_at: day - 9 * 86_400_000 + 11 * 3_600_000 }),
  row('items', 'u1', { title: 'Work out what the strategy means for your team', status: 'unassigned', meeting_id: 'm1' }),
  row('items', 'u2', { title: 'Find admin support for the training', status: 'unassigned', meeting_id: 'm2' }),
  row('items', 'u3', { title: "Slim down tomorrow's deck", status: 'unassigned', meeting_id: 'm2', at: day - 8 * 86_400_000 + 9 * 3_600_000 }),
  row('meetings', 'm3', { title: 'Hiring sync', starts_at: day - 16 * 86_400_000 + 10 * 3_600_000, ends_at: day - 16 * 86_400_000 + 11 * 3_600_000 }),
  { ...row('items', 'd1', { title: 'Share the interview rubric', status: 'dismissed', tags: 'auto-done was-unassigned aged-out', meeting_id: 'm3' }), field_times: { status: day - 2 * 86_400_000 } },
  { ...row('items', 'd2', { title: 'Book the panel room', status: 'dismissed', tags: 'auto-done was-unassigned aged-out' }), field_times: { status: day - 86_400_000 } },
];

for (const scheme of ['light', 'dark'] as const) {
  test(`Tasks Unassigned section in ${scheme}`, async ({ page }, info) => {
    await page.clock.install({ time: morning });
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: unassigned } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    await page.getByRole('treeitem', { name: 'Tasks', exact: true }).first().click();
    const head = page.getByRole('button', { name: /^Unassigned/ });
    await expect(head).toHaveAttribute('aria-expanded', 'false');
    await head.click();
    const section = page.locator('#tasks-unassigned');
    await expect(section.getByText('Strategy day')).toBeVisible();
    await expect(section.getByRole('button', { name: 'Not mine for all' })).toHaveCount(2);
    await expect(section.getByRole('button', { name: 'Take it' })).toHaveCount(1);
    const fold = section.getByRole('button', { name: /^Older than a week/ });
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(section.getByText('2 actions from 1 meeting')).toBeVisible();
    await expect(section.getByText('Mgmt training')).toHaveCount(0);
    await section.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`tasks-unassigned-${scheme}.png`) });
    await fold.click();
    await expect(section.getByRole('button', { name: 'Take it' })).toHaveCount(3);
    expect((await section.getByText('Strategy day').boundingBox())!.y).toBeLessThan((await section.getByText('Mgmt training').boundingBox())!.y);
    await fold.click();
    const dropped = section.getByRole('button', { name: /^Dropped after 14 days/ });
    await expect(section.getByText('2 this week')).toBeVisible();
    await dropped.click();
    await expect(section.getByRole('button', { name: 'Restore', exact: true })).toHaveCount(2);
    await expect(section.getByText(/^Hiring sync · /)).toBeVisible();
    await expect(section.getByText(/^No meeting · /)).toBeVisible();
    expect((await section.getByText('Book the panel room').boundingBox())!.y).toBeLessThan((await section.getByText('Share the interview rubric').boundingBox())!.y);
    await section.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`tasks-unassigned-dropped-${scheme}.png`) });
  });
}

const needs = [
  ...changes,
  row('meetings', 'm5', { title: 'AI training next steps', starts_at: day + 8.5 * 3_600_000, ends_at: day + 9.5 * 3_600_000 }),
  row('items', 'e1', { title: 'Share the outline of the two sessions', status: 'open', meeting_id: 'm5', source: 'action' }),
  row('items', 'e2', { title: 'Send the eval numbers', status: 'open', meeting_id: 'm5', source: 'action' }),
  row('jobs', 'j1', { name: 'Daily digest', schedule: 'daily 07:00', enabled: 1, next_run_at: day + 31 * 3_600_000 }),
  row('runs', 'r1', { job_id: 'j1', started_at: day + 9.4 * 3_600_000, finished_at: day + 9.45 * 3_600_000, status: 'error', output: 'Slack token expired' }),
  row('chats', 'c1', { name: 'Jorinde Stavseng', kind: 'dm', summary: 'asks for the session outline', last_at: day + 8.6 * 3_600_000, waiting: 1 }),
];

for (const scheme of ['light', 'dark'] as const) {
  test(`Overview Up next needs inline actions in ${scheme}`, async ({ page }, info) => {
    await page.clock.install({ time: morning });
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: needs } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    await page.getByRole('treeitem', { name: 'Overview', exact: true }).first().click();
    const section = page.locator('section', { has: page.getByText('Up next', { exact: true }) }).last();
    // Row actions show only on hover or focus.
    await expect(section.locator('.ov-ask-actions:visible')).toHaveCount(0);
    for (const name of ['Copy follow-up', 'Dismiss']) {
      const ask = section.locator('.ov-ask', { has: page.locator('button', { hasText: name }) });
      await ask.hover();
      await expect(ask.getByRole('button', { name })).toBeVisible();
    }
    await expect(section.locator('button', { hasText: 'Run again' })).toHaveCount(1);
    await expect(section.locator('[data-more] .lr-label')).toHaveCSS('color', await section.locator('button', { hasText: 'Copy follow-up' }).evaluate((e) => getComputedStyle(e).color));
    await section.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`overview-needs-${scheme}.png`) });
  });
}

const lateDay = [
  ...changes,
  row('items', 'l1', { title: 'File the expense report', status: 'open', at: day - 86_400_000 + 15 * 3_600_000 }),
  row('items', 'l2', { title: '', status: 'open', at: day + 13 * 3_600_000 }),
];

for (const scheme of ['light', 'dark'] as const) {
  test(`Overview Today overdue and untitled rows in ${scheme}`, async ({ page }, info) => {
    await page.clock.install({ time: morning });
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: lateDay } }));
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    await page.getByRole('treeitem', { name: 'Overview', exact: true }).first().click();
    const today = page.locator('.ov-today');
    const late = today.locator('.tk-row', { hasText: 'File the expense report' });
    await expect(late.locator('.badge.late')).toHaveText('Overdue');
    const oneLine = await page.evaluate(() => { const b = document.createElement('span'); b.className = 'badge late'; b.textContent = 'Late'; document.body.append(b); const h = b.getBoundingClientRect().height; b.remove(); return h; });
    expect((await late.locator('.badge.late').boundingBox())!.height).toBeCloseTo(oneLine, 0);
    const due = late.locator('.as-due.late');
    await expect(due).toBeVisible();
    const untitled = today.locator('.tk-row', { hasText: 'Untitled' });
    await expect(untitled).toBeVisible();
    const plain = untitled.getByText('13:00');
    const err = await page.evaluate(() => { const s = document.createElement('span'); s.style.color = 'var(--err)'; document.body.append(s); const c = getComputedStyle(s).color; s.remove(); return c; });
    await expect(due).toHaveCSS('color', err);
    expect(await plain.evaluate((e) => getComputedStyle(e).color)).not.toBe(err);
    await today.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`overview-late-${scheme}.png`) });
  });
}

const asks = [
  ...changes,
  row('items', 'r1', { title: 'Can you share the eval numbers?', status: 'suggested', source: 'slack', people: 'Mira Holt', at: day + 7 * 3_600_000,
    draft: "Sure, the numbers from Tuesday's run are in the eval doc: accuracy 87.2%, up 1.4 from last week. I'll post the full table in the channel after the review." }),
];

for (const scheme of ['light', 'dark'] as const) {
  test(`Up next ask Send confirm in ${scheme}`, async ({ page }, info) => {
    const posts: string[] = [];
    await page.clock.install({ time: morning });
    await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: asks } }));
    await page.route('**/api/assistant/slack/reply*', (r) => { posts.push(r.request().postData() ?? ''); return r.fulfill({ json: { status: 'sent', url: null } }); });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?view=assistant');
    await page.getByRole('treeitem', { name: 'Overview', exact: true }).first().click();
    await expect(page.getByText('Can you share the eval numbers?')).toBeVisible();
    const ask = page.locator('.ov-ask', { hasText: 'Can you share the eval numbers?' });
    await ask.hover();
    await ask.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(ask.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    const block = page.getByRole('group', { name: 'Confirm reply' });
    await expect(block.getByText(/accuracy 87.2%/)).toBeVisible();
    await expect(block.getByText('Mira Holt')).toBeVisible();
    expect(posts).toHaveLength(0);
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`upnext-confirm-${scheme}.png`) });
    await page.keyboard.press('Escape');
    await expect(block).toHaveCount(0);
    expect(posts).toHaveLength(0);
  });
}
