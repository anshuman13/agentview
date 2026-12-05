import { expect, test, type Page } from '@playwright/test';
import { shoot } from './shots';

// The design screens, captured in light and dark by the desktop (Chrome) and webkit projects into e2e/shots/<engine>/.

const morning = new Date();
morning.setHours(9, 40, 0, 0);
const day = new Date(morning).setHours(0, 0, 0, 0);
const row = (table: string, id: string, fields: Record<string, unknown>) => ({ table, id, profile: 'work', updated_at: day, version: 1, deleted: false, field_times: {}, fields });
const wiki = [
  row('pages', 'p1', { title: 'Release process', section: 'Engineering', summary: 'How a release goes out', sort: 1, state: 'live' }),
  row('pages', 'p2', { title: 'On-call', section: 'Engineering', summary: 'Who is on call and how to page', sort: 2, state: 'live' }),
  row('pages', 'p3', { title: 'Hiring plan', section: 'Team', summary: 'Open roles this quarter', sort: 3, state: 'live' }),
];

async function codexList(page: Page, list: string) {
  await page.clock.setFixedTime(morning);
  await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: wiki } }));
  await page.goto('/?view=assistant');
  if (list !== 'today') await page.getByRole('button', { name: list, exact: true }).first().click();
}

const screens: Record<string, (page: Page) => Promise<void>> = {
  'source-control': async (page) => {
    await page.goto('/');
    await page.locator('.activitybar [data-view="changes"]').click();
    await expect(page.locator('.sidebar').getByText('Keep the user signed in for an hour after login').first()).toBeVisible();
  },
  sidebar: async (page) => {
    await page.goto('/');
    const chats = page.locator('.activitybar [data-view="chats"]');
    if (!(await chats.getAttribute('class'))?.includes('active')) await chats.click();
    await expect(page.locator('.sidebar').getByText('Fix the login bug').first()).toBeVisible();
    await expect(page.locator('.sidebar').getByText('e2e suite').first()).toBeVisible();
  },
  home: async (page) => {
    await codexList(page, 'today');
    await expect(page.locator('.as-editor')).toBeVisible();
    await expect(page.locator('.brief .tr .tr-user').first()).toBeVisible();
  },
  chat: async (page) => {
    await page.goto('/?chat=c1');
    await expect(page.locator('.brief .tr .tr-user').filter({ hasText: 'Now run the tests' })).toBeVisible();
  },
  'settings-models': async (page) => {
    await page.route('**/api/openrouter', (r) => r.fulfill({ json: { hasKey: true, maskedKey: 'sk-...4f2a', default: 'sonnet', models: { opus: 'anthropic/claude-opus', sonnet: 'anthropic/claude-sonnet', haiku: 'anthropic/claude-haiku', fable: '' } } }));
    await page.goto('/?page=settings');
    const models = page.getByText('OpenRouter', { exact: true }).first();
    await models.scrollIntoViewIfNeeded();
    await expect(models).toBeVisible();
  },
  wiki: async (page) => {
    await codexList(page, 'Wiki');
    await expect(page.getByText('Release process').first()).toBeVisible();
  },
};

for (const [name, open] of Object.entries(screens)) {
  test(`design screen ${name}`, async ({ page }, info) => {
    await shoot(page, info, name, open);
  });
}
