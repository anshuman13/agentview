import { expect, test, type Locator, type Page } from './test';
import { shoot, type State } from './shots';

// The design screens, captured in light and dark by the desktop (Chrome) and webkit projects into e2e/shots/<engine>/.

const morning = new Date();
morning.setHours(9, 40, 0, 0);
const day = new Date(morning).setHours(0, 0, 0, 0);
const row = (table: string, id: string, fields: Record<string, unknown>) => ({ table, id, profile: 'work', updated_at: day, version: 1, deleted: false, field_times: {}, fields });
const wiki = [
  row('pages', 'p1', { title: 'Release process', section: 'Engineering', summary: 'How a release goes out', sort: 1, state: 'live' }),
  row('pages', 'p2', { title: 'On-call', section: 'Engineering', summary: 'Who is on call and how to page', sort: 2, state: 'live' }),
  row('pages', 'p3', { title: 'Hiring plan', section: 'Team', summary: 'Open roles this quarter', sort: 3, state: 'live' }),
  row('facts', 'f1', { text: 'Releases go out on Tuesdays after the payments check.', page_id: 'p1', heading: 'Steps', state: 'live', at: day }),
  row('facts', 'f2', { text: 'The release owner posts the notes in the team channel.', page_id: 'p1', heading: 'Steps', state: 'live', at: day }),
  row('facts', 'f3', { text: 'A hotfix skips the Tuesday window.', page_id: 'p1', heading: 'Exceptions', state: 'proposed', at: day }),
];
const hour = (h: number) => new Date(morning).setHours(h, 0, 0, 0);
const tasks = [
  row('items', 't1', { title: 'Ship the release notes', text: '', status: 'open', at: hour(15) }),
  row('items', 't2', { title: 'Review the payments rollout plan', text: '', status: 'open', at: hour(17) }),
  row('items', 't3', { title: 'Ship checklist for the store', text: '', status: 'note', at: null }),
];

const meetings = [
  row('meetings', 'm1', { title: 'Payments sync', starts_at: hour(11), ends_at: hour(11) + 1_800_000, people: 'Kari, Ola, Nina' }),
  row('meetings', 'm2', { title: 'Release review', starts_at: hour(14), ends_at: hour(15), people: 'Ola, Per' }),
  row('meetings', 'm3', { title: 'Team standup', starts_at: hour(9) - 86_400_000, ends_at: hour(9) - 86_400_000 + 900_000, people: 'Kari, Ola, Nina, Per', summary: 'Release moves to Tuesday.' }),
];
const jobs = [
  row('jobs', 'j1', { name: 'Morning briefing', schedule: 'weekdays 08:00', prompt: 'Summarise my day', enabled: 1 }),
  row('jobs', 'j2', { name: 'Dependency check', schedule: 'weekly mon 09:00', prompt: 'Check for outdated packages', enabled: 0 }),
];

async function codexList(page: Page, list: string, rows: unknown[] = [...wiki, ...tasks]) {
  await page.clock.setFixedTime(morning);
  await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: rows } }));
  await page.goto('/?view=assistant');
  if (list !== 'today') await page.getByRole('treeitem', { name: list, exact: true }).first().click();
}

async function settingsData(page: Page) {
  await page.route('**/api/openrouter', (r) => r.fulfill({ json: { hasKey: true, maskedKey: 'sk-...4f2a', default: 'sonnet', models: { opus: 'anthropic/claude-opus', sonnet: 'anthropic/claude-sonnet', haiku: 'anthropic/claude-haiku', fable: '' } } }));
  await page.route('**/api/settings', (r) => r.fulfill({ json: {
    deploy: false, accountLabels: { main: 'Account 1', alt: 'Account 2', alt2: 'Account 3' }, defaultProvider: 'claude', featureUse: true,
    providers: [{ id: 'claude', label: 'Claude', modelSet: 'claude', enabled: true }, { id: 'openrouter', label: 'OpenRouter', modelSet: 'claude', enabled: true }, { id: 'codex', label: 'Codex', modelSet: 'codex', enabled: true }],
  } }));
}

const usageDay = (i: number) => ({ day: new Date(Date.UTC(2026, 10, 6 + i)).toISOString().slice(0, 10), input: 20000 + (i % 5) * 9000, output: 8000 + (i % 3) * 4000, cacheWrite: 30000 + (i % 4) * 10000, cacheRead: 200000 + (i % 7) * 60000 });
const usageSeries = Array.from({ length: 28 }, (_, i) => ({ at: morning.getTime() - (27 - i) * 6 * 3_600_000, fiveHour: (i * 17) % 90, week: 10 + i * 1.5 }));
const usageReport = { accounts: [
  { account: 'main', name: 'Account 1', latest: { at: morning.getTime(), fiveHour: { pct: 39, resetsAt: morning.getTime() + 2 * 3_600_000 }, week: { pct: 48, resetsAt: morning.getTime() + 3 * 86_400_000 }, models: [{ name: 'seven_day_opus', pct: 92, resetsAt: morning.getTime() + 3 * 86_400_000 }] }, series: usageSeries, days: Array.from({ length: 30 }, (_, i) => usageDay(i)) },
  { account: 'codex', name: 'Codex', latest: { at: morning.getTime(), fiveHour: { pct: 12, resetsAt: null }, models: [] }, series: [], days: Array.from({ length: 30 }, (_, i) => usageDay(i + 3)) },
] };

async function mcpData(page: Page) {
  const tools = [{ name: 'search_issues', description: 'Search issues' }, { name: 'create_issue', description: 'Create an issue' }];
  await page.route('**/api/mcp/probe*', (r) => r.fulfill({ json: [
    { name: 'github', status: 'connected', scope: 'user', type: 'stdio', command: 'npx github-mcp', tools },
    { name: 'linear', status: 'connected', scope: 'user', type: 'http', command: 'https://mcp.linear.app/sse', tools },
    { name: 'postgres', status: 'failed', scope: 'project', type: 'stdio', command: 'pg-mcp', error: 'Connection refused' },
    { name: 'notes', status: 'needs-auth', scope: 'local', type: 'http', command: 'https://notes.example.com/mcp' },
  ] }));
  await page.route('**/api/mcp/groups*', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/mcp/connectors*', (r) => r.fulfill({ json: [] }));
  await page.route('**/api/mcp/icon*', (r) => r.fulfill({ status: 404, body: '' }));
}

const loginOld = 'import { find } from "./users";\n\n// Signs the user in.\nexport function login(id: string) {\n  const ttl = 60;\n  return find(id);\n}\n';
const loginNew = 'import { find } from "./users";\n\n// Signs the user in for an hour.\nexport function login(id: string) {\n  const ttl = 3600;\n  const user = find(id);\n  return { user, ttl };\n}\n';

async function openCode(page: Page) {
  await page.route((u) => u.pathname === '/api/file', (r) => r.fulfill({ json: { content: loginNew, original: loginOld } }));
  await page.goto('/');
  await page.locator('.activitybar [data-view="changes"]').click();
  await page.locator('.scm-file').filter({ hasText: 'login.ts' }).click();
  await expect(page.locator('.cd-pane .cm-editor').first()).toBeVisible();
  await page.mouse.move(640, 790);
}

const d = (name: string) => ({ name, dir: true, hidden: false });
const fl = (name: string) => ({ name, dir: false, hidden: false });
const tree: Record<string, unknown[]> = {
  '': [d('server'), d('web'), fl('.gitignore'), fl('package.json'), fl('README.md')],
  server: [d('src'), fl('tsconfig.json')],
  'server/src': [d('session'), fl('index.ts')],
  'server/src/session': [fl('build.test.ts'), fl('build.ts'), fl('chatMentions.test.ts'), fl('chatMentions.ts'), fl('compaction.ts'), fl('a-rather-long-file-name-for-the-session-store-migration.ts'), fl('styles.css')],
};

async function openExplorer(page: Page) {
  await page.route((u) => u.pathname === '/api/dir', (r) => r.fulfill({ json: tree[new URL(r.request().url()).searchParams.get('path') ?? ''] ?? [] }));
  await page.goto('/');
  await page.locator('.activitybar [data-view="explorer"]').click();
  const files = page.getByRole('tree', { name: 'Files' });
  for (const p of ['server', 'server/src', 'server/src/session']) {
    const row = files.locator(`[data-path="${p}"]`);
    if (await row.getAttribute('aria-expanded') !== 'true') await row.click();
  }
  const nested = files.locator('[data-path="server/src/session/build.ts"]');
  if (await nested.getAttribute('aria-expanded') === 'true') await nested.locator('.ex-twistie').click();
  await expect(files.locator('[data-path="server/src/session/compaction.ts"]')).toBeVisible();
  await page.mouse.move(640, 790);
}

async function openTerminal(page: Page) {
  await page.route((u) => u.pathname === '/api/terms', (r) => r.fulfill({ json: [{ id: 'k1', name: 'zsh' }, { id: 'k2', name: 'bun test' }] }));
  await page.routeWebSocket((u) => u.pathname === '/ws' && u.searchParams.has('term'), () => {});
  await openCode(page);
  await page.evaluate(() => window.dispatchEvent(new Event('agentview:terminal')));
  await expect(page.locator('.term-tab').filter({ hasText: 'bun test' })).toBeVisible();
}

async function openBrowser(page: Page) {
  await page.routeWebSocket((u) => u.pathname === '/ws' && u.search.includes('chrome'), (ws) => {
    ws.onMessage(() => {});
    ws.send(JSON.stringify({ t: 'state', state: 'on' }));
    ws.send(JSON.stringify({ t: 'tabs', tabs: [{ id: 'a', url: 'http://localhost:5173/settings', title: 'Dev app' }], current: 'a', pinned: null }));
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Switch between the file and the browser' }).click();
  await expect(page.getByRole('textbox', { name: 'Address' })).toHaveValue('http://localhost:5173/settings');
  await page.mouse.move(640, 790);
}

async function openPalette(page: Page) {
  await page.goto('/');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
    await expect(palette).toBeVisible({ timeout: 500 });
  }).toPass();
}

const screens: Record<string, (page: Page) => Promise<void>> = {
  'source-control': async (page) => {
    await page.goto('/');
    await page.locator('.activitybar [data-view="changes"]').click();
    await expect(page.locator('.sidebar').getByText('Keep the user signed in for an hour after login').first()).toBeVisible();
  },
  'source-control-hover': async (page) => {
    await screens['source-control'](page);
    await page.locator('.scm-file').filter({ hasText: 'login.ts' }).hover();
  },
  'source-control-menu': async (page) => {
    await screens['source-control'](page);
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: /Review changes/ })).toBeVisible();
  },
  'overlay-tooltip': async (page) => {
    await screens['source-control'](page);
    await page.locator('.scm-head').hover();
    await page.getByRole('button', { name: 'Refresh', exact: true }).hover();
    await expect(page.locator('.ui-tooltip:popover-open')).toBeVisible();
  },
  'overlay-dialog': async (page) => {
    await page.goto('/design/confirm');
    await page.getByRole('button', { name: 'Open destructive' }).click();
    await expect(page.getByRole('alertdialog').or(page.getByRole('dialog')).first()).toBeVisible();
  },
  'overlay-popover': async (page) => {
    await page.goto('/design/popover');
    await page.getByRole('button', { name: 'Filters' }).first().click();
    await expect(page.locator('.ui-popover:popover-open')).toBeVisible();
    await page.mouse.move(1200, 880);
  },
  'overlay-menu': async (page) => {
    await page.goto('/design/menu');
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('menuitem', { name: 'With icon' })).toBeVisible();
    await page.getByRole('menuitem', { name: 'With icon' }).hover();
  },
  'overlay-toast': async (page) => {
    await page.goto('/design/toast');
    await page.getByRole('button', { name: 'Done with Undo' }).click();
    await expect(page.locator('.ui-toast-region:not(.ui-toast-inline) .ui-toast')).toBeVisible();
    await page.mouse.move(1200, 880);
  },
  sidebar: async (page) => {
    await page.goto('/');
    const chats = page.locator('.activitybar [data-view="chats"]');
    if (!(await chats.getAttribute('class'))?.includes('active')) await chats.click();
    await expect(page.locator('.sidebar').getByText('Fix the login bug').first()).toBeVisible();
    await expect(page.locator('.sidebar').getByText('e2e suite').first()).toBeVisible();
  },
  'sidebar-hover': async (page) => {
    await screens.sidebar(page);
    await page.locator('.chat-row').filter({ hasText: 'Fix the login bug' }).first().hover();
  },
  'sidebar-menu': async (page) => {
    await screens.sidebar(page);
    await page.locator('.chat-row').filter({ hasText: 'Detached checkout' }).first().click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  },
  explorer: openExplorer,
  github: async (page) => {
    await page.goto('/');
    await page.locator('.activitybar [data-view="github"]').click();
    await expect(page.locator('.sidebar').getByText('Test PR').first()).toBeVisible();
  },
  home: async (page) => {
    await codexList(page, 'today');
    await expect(page.locator('.as-editor')).toBeVisible();
    await expect(page.locator('.brief .tr .tr-user').first()).toBeVisible();
  },
  'home-search': async (page) => {
    await codexList(page, 'today');
    const field = page.getByRole('searchbox', { name: 'Search everything' });
    await field.click();
    await page.locator('.hs-layer').getByRole('button', { name: 'Due today' }).click();
    await field.pressSequentially('ship');
    await expect(page.locator('.hs-layer .sr-hits .lr').first()).toBeVisible();
    await page.mouse.move(640, 790);
  },
  chat: async (page) => {
    await page.goto('/?chat=c1');
    await expect(page.locator('.brief .tr .tr-user').filter({ hasText: 'Now run the tests' })).toBeVisible();
  },
  'chat-hover': async (page) => {
    await screens.chat(page);
    await page.locator('.tr-buildbar .lr').filter({ hasText: 'Polish the sidebar build rows' }).hover();
  },
  'chat-empty': async (page) => {
    await page.goto('/?chat=c4');
    await expect(page.getByText('No messages yet')).toBeVisible();
  },
  'chat-tools': async (page) => {
    await screens.chat(page);
    const fold = page.locator('.brief .tr [id="turn-work:u1"] .tr-tools');
    await fold.scrollIntoViewIfNeeded();
    await fold.click();
    const work = page.locator('.page-work').filter({ hasText: 'What Claude did' }).last();
    await work.locator('.tr-step').filter({ hasText: 'login.test.ts' }).first().locator('.tr-text').click();
    await expect(work.locator('.tr-detail pre').first()).toBeVisible();
    await page.mouse.move(640, 790);
  },
  settings: async (page) => {
    await settingsData(page);
    await page.goto('/?page=settings');
    await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible();
  },
  'settings-models': async (page) => {
    await settingsData(page);
    await page.goto('/?page=settings');
    const models = page.getByText('OpenRouter', { exact: true }).first();
    await models.scrollIntoViewIfNeeded();
    await expect(page.getByRole('radiogroup', { name: 'New chats' })).toBeVisible();
  },
  'settings-models-edit': async (page) => {
    await screens['settings-models'](page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.getByRole('radiogroup', { name: 'Default model' })).toBeVisible();
    await page.getByRole('button', { name: 'Save', exact: true }).scrollIntoViewIfNeeded();
  },
  usage: async (page) => {
    await page.clock.setFixedTime(morning);
    await page.route('**/api/usage*', (r) => r.fulfill({ json: usageReport }));
    await page.goto('/?page=usage');
    await expect(page.getByRole('meter', { name: '5-hour' }).first()).toBeVisible();
  },
  mcp: async (page) => {
    await mcpData(page);
    await page.goto('/?page=mcp');
    await expect(page.getByRole('table', { name: 'MCP servers' })).toBeVisible();
  },
  'mcp-hover': async (page) => {
    await screens.mcp(page);
    await page.locator('.mcp-tr').filter({ hasText: 'github' }).hover();
  },
  connect: async (page) => {
    await page.route('**/api/connect*', (r) => r.fulfill({ json: { urls: ['http://mac.netbird.cloud:7777'] } }));
    await page.goto('/');
    await page.getByRole('button', { name: 'Open on phone' }).click();
    await expect(page.locator('.connect-qr')).toBeVisible();
  },
  wiki: async (page) => {
    await codexList(page, 'Wiki');
    await expect(page.getByText('Release process').first()).toBeVisible();
  },
  'wiki-hover': async (page) => {
    await screens.wiki(page);
    await page.locator('.wk-rows .lr').filter({ hasText: 'Release process' }).hover();
  },
  'wiki-page': async (page) => {
    await screens.wiki(page);
    await page.locator('.wk-rows .lr').filter({ hasText: 'Release process' }).click();
    await expect(page.getByText('Releases go out on Tuesdays').first()).toBeVisible();
    await page.locator('.wk-item').first().hover();
  },
  'wiki-feed': async (page) => {
    await screens.wiki(page);
    await page.locator('.codex-head').getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Feed' }).click();
    await expect(page.getByRole('tree', { name: 'Recently updated' })).toBeVisible();
  },
  code: openCode,
  'code-split': async (page) => {
    await openCode(page);
    const split = page.getByRole('button', { name: 'Show the change side by side' });
    if (await split.count()) await split.click();
    await expect(page.locator('.cd-pane .cm-mergeView')).toBeVisible();
    await page.mouse.move(640, 790);
  },
  'code-tab-hover': async (page) => {
    await openCode(page);
    await page.getByRole('tab', { name: /login\.ts/ }).hover();
  },
  terminal: openTerminal,
  browser: openBrowser,
  palette: async (page) => {
    await openPalette(page);
    await page.mouse.move(640, 790);
  },
  'palette-query': async (page) => {
    await openPalette(page);
    await page.getByRole('dialog', { name: 'Command palette' }).getByRole('textbox').fill('the');
    await page.mouse.move(640, 790);
  },
  'file-switcher': async (page) => {
    await page.route((u) => u.pathname === '/api/files', (r) => r.fulfill({ json: ['src/login.ts', 'src/session/store.ts', 'src/users.ts', 'README.md'] }));
    await page.goto('/');
    await expect(page.locator('.sidebar')).toBeVisible();
    await page.keyboard.press('Meta+p');
    await expect(page.getByRole('dialog').getByText('store.ts')).toBeVisible();
  },
  'design-site': async (page) => {
    await page.goto('/design/listrow');
    await expect(page.locator('.ds-article')).toBeVisible();
  },
  'design-overview': async (page) => {
    await page.goto('/design');
    await expect(page.locator('.ds-overview').first()).toBeVisible();
  },
  tasks: (page) => codexList(page, 'Tasks'),
  'tasks-empty': (page) => codexList(page, 'Tasks', wiki),
  meetings: (page) => codexList(page, 'Meetings'),
  'meetings-list': (page) => codexList(page, 'Meetings', [...wiki, ...tasks, ...meetings]),
  jobs: (page) => codexList(page, 'Jobs'),
  'jobs-list': (page) => codexList(page, 'Jobs', [...wiki, ...tasks, ...jobs]),
  goals: (page) => codexList(page, 'Goals'),
  finance: async (page) => {
    await page.addInitScript(() => localStorage.setItem('av.finance.portfolio', 'shown'));
    await page.goto('/?page=finance&view=portfolio');
    await expect(page.locator('.fn-total')).toBeVisible();
  },
  'finance-markets': async (page) => {
    await page.goto('/?page=finance');
    await expect(page.locator('.fn-macro')).toBeVisible();
  },
  'finance-watchlist': async (page) => {
    await page.addInitScript(() => localStorage.setItem('av.finance.portfolio', 'shown'));
    await page.goto('/?page=finance&view=watchlist');
    await expect(page.locator('.fn-watch-add')).toBeVisible();
  },
  'finance-personal': async (page) => {
    await page.addInitScript(() => localStorage.setItem('av.finance.portfolio', 'shown'));
    await page.goto('/?page=finance&view=personal');
    await expect(page.locator('.fn-personal .fn-stat').first()).toBeVisible();
  },
  travel: async (page) => {
    await page.goto('/?page=travel');
    await expect(page.locator('.page-body')).toBeVisible();
  },
  sketches: async (page) => {
    await page.goto('/?page=sketches');
    await expect(page.locator('.page-body')).toBeVisible();
  },
};

// Interactive states shot after a screen opens, as <screen>-<state>-<scheme>.png.
const states: Record<string, State[]> = {
  tasks: [{ name: 'work', open: (p) => p.getByRole('radio', { name: 'Work' }) }],
  'meetings-list': [{ name: 'menu', open: (p) => p.locator('.codex-head').getByRole('button', { name: 'More' }) }],
  'jobs-list': [{ name: 'row-hover', hover: (p) => p.locator('.jb-row').first() }],
  chat: [
    { name: 'reply-hover', hover: (p) => p.locator('.brief .tr-assistant').filter({ hasText: 'Fixed the session length' }) },
    { name: 'stop-press', press: (p) => p.locator('.brief-input').getByRole('button', { name: /^Stop/ }) },
    { name: 'state-open', open: (p) => p.locator('.brief .tl-state') },
  ],
  explorer: [
    { name: 'tree-hover', hover: (p) => p.locator('[data-path="server/src/session/compaction.ts"]') },
    { name: 'nest-open', open: (p) => p.locator('[data-path="server/src/session/build.ts"] .ex-twistie') },
  ],
  home: [
    { name: 'task-hover', hover: (p) => p.locator('.ov-task') },
    { name: 'idea-hover', hover: (p) => p.locator('.ov-ask .lr').filter({ hasText: 'I can help' }) },
  ],
};

for (const [name, open] of Object.entries(screens)) {
  test(`design screen ${name}`, async ({ page }, info) => {
    await shoot(page, info, name, open, states[name]);
  });
}

// A tooltip sits beside its trigger, never at the window's top-left (Settings > Models showed "OpenRouter" there).
async function besideTrigger(page: Page, trigger: Locator) {
  await trigger.hover();
  const tip = page.locator('.ui-tooltip:popover-open');
  await expect(tip).toBeVisible();
  const t = (await trigger.boundingBox())!;
  const b = (await tip.boundingBox())!;
  expect(b.y + b.height <= t.y + 1 || b.y >= t.y + t.height - 1).toBe(true);
  expect(Math.min(Math.abs(b.y + b.height - t.y), Math.abs(b.y - t.y - t.height))).toBeLessThanOrEqual(8);
  expect(b.x).toBeLessThan(t.x + t.width);
  expect(b.x + b.width).toBeGreaterThan(t.x);
  await page.mouse.move(640, 790);
  await expect(tip).toBeHidden();
}

test('tooltips sit beside their trigger', async ({ page }) => {
  await screens['source-control'](page);
  await page.locator('.scm-head').hover();
  await besideTrigger(page, page.getByRole('button', { name: 'Refresh', exact: true }));
  await besideTrigger(page, page.locator('.scm-commit-row .lr-label').filter({ hasText: 'Keep the user signed in' }));
  await page.route('**/api/openrouter', (r) => r.fulfill({ json: { hasKey: true, maskedKey: 'sk-...4f2a', default: 'sonnet', models: {} } }));
  await page.goto('/?page=settings');
  const row = page.getByText('OpenRouter', { exact: true }).first();
  await row.scrollIntoViewIfNeeded();
  expect(await row.getAttribute('title')).toBeNull();
  await row.hover();
  await page.waitForTimeout(700);
  for (const tip of await page.locator('.ui-tooltip:popover-open').all()) {
    const b = (await tip.boundingBox())!;
    expect(b.x > 8 || b.y > 8).toBe(true);
  }
});

// Settings > Models: OpenRouter, Codex and New chats are plain rows with one background and no dividers, New chats is a
// SegmentedControl, and the info tooltip sits beside its button.
test('Settings > Models rows share one look and New chats is a SegmentedControl', async ({ page }) => {
  await screens['settings-models'](page);
  const group = page.locator('.st-group').filter({ has: page.getByText('OpenRouter', { exact: true }) });
  const look = await group.locator('.st-row').evaluateAll((rows) => rows.map((r) => {
    const c = getComputedStyle(r);
    return [c.backgroundColor, c.borderTopWidth, c.borderBottomWidth, c.boxShadow].join(' ');
  }));
  expect(look.length).toBe(3);
  expect(new Set(look)).toEqual(new Set(['rgba(0, 0, 0, 0) 0px 0px none']));
  const chats = page.getByRole('radiogroup', { name: 'New chats' });
  await expect(chats.getByRole('radio')).toHaveCount(3);
  await expect(chats.getByRole('radio', { name: 'Claude' })).toHaveAttribute('aria-checked', 'true');
  await group.locator('.sh').hover();
  await besideTrigger(page, page.getByRole('button', { name: 'About models' }));
});

test('list rows move with arrows, Home, End and type-ahead', async ({ page }) => {
  await screens['source-control'](page);
  const tree = page.getByRole('tree', { name: 'Source control' });
  const first = tree.locator('.lr').first();
  await first.focus();
  await expect(first).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(tree.locator('.lr').nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(tree.locator('.lr').last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(first).toBeFocused();
  await page.keyboard.type('add');
  await expect(tree.locator('.lr').filter({ hasText: 'Add a test' })).toBeFocused();
  await expect(tree.locator('.lr[tabindex="0"]')).toHaveCount(1);
});

// Sidebar build rows: the state, the More button and "Writing spec" stay in their places at every sidebar width, and
// the title is cut only after the description is gone.
test('sidebar build rows keep their places at 240, 300 and 400px', async ({ page }) => {
  await screens.sidebar(page);
  const spec = page.locator('.chat-build').filter({ hasText: 'Polish the sidebar build rows' });
  const running = page.locator('.chat-build').filter({ hasText: 'e2e suite' });
  await expect(spec).toBeVisible();
  let ends: number[] | null = null;
  for (const w of [240, 300, 400]) {
    await page.evaluate((w) => document.querySelector<HTMLElement>('.workbench')!.style.setProperty('--sidebar-w', `${w}px`), w);
    await expect.poll(() => page.locator('.sidebar').evaluate((n) => Math.round(n.getBoundingClientRect().width))).toBe(w);
    const side = (await page.locator('.sidebar').boundingBox())!;
    await expect(spec.locator('.lr-desc')).toContainText('Writing spec');
    await expect(spec.locator('.lr-trail .chat-run')).toHaveCount(0);
    await expect(page.locator('.chat-row:not(.chat-build) .lr-trail .chat-run[aria-label="Running"]')).toHaveText('');
    const at: number[] = [];
    const rest = (await running.locator('.lr-rest').boundingBox())!;
    at.push(side.x + side.width - (rest.x + rest.width));
    for (const r of [running, spec]) {
      await r.hover();
      const more = (await r.getByRole('button', { name: 'More' }).boundingBox())!;
      at.push(side.x + side.width - (more.x + more.width));
    }
    await page.mouse.move(640, 790);
    if (ends) at.forEach((x, i) => expect(Math.abs(x - ends![i]), `slot ${i} at ${w}px`).toBeLessThanOrEqual(1));
    ends ??= at;
    const cut = await spec.evaluate((n) => {
      const label = n.querySelector<HTMLElement>('.lr-label')!;
      return { label: label.scrollWidth > label.clientWidth + 1, desc: (() => { const d = n.querySelector<HTMLElement>('.lr-desc')!; return d.clientWidth - parseFloat(getComputedStyle(d).paddingLeft); })() };
    });
    if (cut.label) expect(cut.desc, `description at ${w}px`).toBeLessThanOrEqual(1);
  }
});

test('Home search shows filters as tokens, one filter row and rows in the list', async ({ page }) => {
  await screens['home-search'](page);
  const field = page.getByRole('searchbox', { name: 'Search everything' });
  await expect(field).toHaveValue('ship');
  await expect(page.locator('.hs-field .tf-token')).toHaveText('Due today');
  const layer = page.locator('.hs-layer');
  await expect(layer.locator('.task-chips')).toHaveCount(1);
  await expect(layer.getByRole('radiogroup', { name: 'Search scope' })).toBeVisible();
  await expect(layer.getByRole('button', { name: 'Due today' })).toHaveAttribute('aria-pressed', 'true');
  const chips = (await layer.locator('.task-chips').boundingBox())!;
  const head = (await layer.locator('.sh-label').first().boundingBox())!;
  expect(Math.abs(head.x - chips.x)).toBeLessThanOrEqual(1);
  await field.evaluate((n: HTMLInputElement) => n.setSelectionRange(0, 0));
  await field.press('Backspace');
  await expect(page.locator('.hs-field .tf-token')).toHaveCount(0);
  await expect(field).toHaveValue('ship');
});

// Tasks, Meetings and Jobs start rows at the title edge and have the same search field in the header.
async function titleEdge(page: Page, row: Locator) {
  await expect(row).toBeVisible();
  await expect(page.locator('.codex-head .hs-field')).toBeVisible();
  const title = (await page.locator('.codex-head [role=heading]').boundingBox())!;
  expect(Math.abs((await row.boundingBox())!.x - title.x)).toBeLessThanOrEqual(1);
}

test('Tasks sections start at the title edge', async ({ page }) => {
  await codexList(page, 'Tasks');
  await titleEdge(page, page.locator('.tasks .as-scroll .sh-label').first());
});

test('Meetings sections start at the title edge', async ({ page }) => {
  await codexList(page, 'Meetings', meetings);
  await titleEdge(page, page.locator('.mt-page-list .sh-label').first());
});

test('Jobs rows start at the title edge and keep More in the row', async ({ page }) => {
  await codexList(page, 'Jobs', jobs);
  const job = page.locator('.jb-row').filter({ hasText: 'Morning briefing' });
  await titleEdge(page, job.locator('.lr-label'));
  await expect(job.getByRole('button', { name: 'More' })).toBeHidden();
  await job.hover();
  await job.getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('menuitem', { name: 'Run now' })).toBeVisible();
});

test('the Show control moves and picks with the arrow keys', async ({ page }) => {
  await codexList(page, 'today');
  const show = page.getByRole('radiogroup', { name: 'Show work, personal or both' });
  await show.getByRole('radio', { name: 'All' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(show.getByRole('radio', { name: 'Work' })).toBeFocused();
  await expect(show.getByRole('radio', { name: 'Work' })).toHaveAttribute('aria-checked', 'true');
  await expect(show.locator('[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('End');
  await expect(show.getByRole('radio', { name: 'Personal' })).toHaveAttribute('aria-checked', 'true');
});

// The chat has no cards: the pane, tasks, tool output and composer carry no card border or shadow; build bar rows are
// 28px and run the full width of the chat; folds are 22px rows.
test('the chat has no cards and flat rows', async ({ page }) => {
  await screens['chat-tools'](page);
  const style = (sel: string) => page.locator(sel).first().evaluate((n) => {
    const s = getComputedStyle(n);
    return { border: s.borderTopWidth, radius: s.borderTopLeftRadius, shadow: s.boxShadow };
  });
  expect(await style('.brief')).toEqual({ border: '0px', radius: '0px', shadow: 'none' });
  expect((await style('.tr-tasks')).border).toBe('0px');
  expect((await style('.cp-card')).shadow).toBe('none');
  expect((await style('.page-work .tr-detail pre')).border).toBe('0px');
  const brief = (await page.locator('.brief').boundingBox())!;
  for (const row of await page.locator('.tr-buildbar .lr').all()) {
    const b = (await row.boundingBox())!;
    expect(b.height).toBe(28);
    expect(Math.abs(b.width - brief.width)).toBeLessThanOrEqual(1);
  }
  const fold = (await page.locator('.page-work .tr-box > .lr').first().boundingBox())!;
  expect(fold.height).toBe(22);
});

test('wiki rows highlight their full width, More included, with a bare icon 8px from the label', async ({ page }) => {
  await screens.wiki(page);
  const row = page.locator('.wk-rows .lr').filter({ hasText: 'Release process' });
  await row.hover();
  const more = row.getByRole('button', { name: 'More' });
  await expect(more).toBeVisible();
  const r = (await row.boundingBox())!;
  const m = (await more.boundingBox())!;
  const main = (await page.locator('.wk-main').boundingBox())!;
  expect(Math.round(r.x)).toBe(Math.round(main.x - 8));
  expect(Math.round(r.width)).toBe(Math.round(main.width + 16));
  expect(m.x).toBeGreaterThan(r.x);
  expect(m.x + m.width).toBeLessThanOrEqual(r.x + r.width);
  const hover = await row.evaluate((n) => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--list-hover)';
    n.parentElement!.append(probe);
    const c = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return c;
  });
  expect(await row.evaluate((n) => getComputedStyle(n).backgroundColor)).toBe(hover);
  expect(await row.locator('.lr-acts').evaluate((n) => getComputedStyle(n).backgroundColor)).toBe(hover);
  const icon = row.locator('.lr-icon');
  expect(await icon.evaluate((n) => [getComputedStyle(n).backgroundColor, getComputedStyle(n).width].join(' '))).toBe('rgba(0, 0, 0, 0) 16px');
  const i = (await icon.boundingBox())!;
  const l = (await row.locator('.lr-label').boundingBox())!;
  expect(Math.round(l.x - i.x - i.width)).toBe(8);
});

test('editor tabs are underline tabs and the code toolbar buttons carry their names', async ({ page }) => {
  await openCode(page);
  const tab = page.getByRole('tab', { name: /login\.ts/ });
  const line = await tab.evaluate((el) => {
    const s = getComputedStyle(el, '::after');
    return { height: s.height, bottom: s.bottom, radius: getComputedStyle(el).borderRadius };
  });
  expect(line).toEqual({ height: '2px', bottom: '0px', radius: '0px' });
  await expect(page.getByRole('button', { name: 'Show the change side by side' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Word wrap' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.ui-spinner')).toHaveCount(0);
});

// Menu items are 26px and every label starts at one x, also when only some items have an icon (Meetings More).
test('menu items are 26px with labels on one edge', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await codexList(page, 'Meetings', [...wiki, ...tasks, ...meetings]);
  await page.locator('.codex-head').getByRole('button', { name: 'More' }).click();
  const items = page.getByRole('menu').getByRole('menuitem');
  const xs = await items.evaluateAll((els) => els.map((el) => {
    const label = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
    const r = document.createRange();
    r.selectNodeContents(label!);
    return [Math.round(r.getBoundingClientRect().left), (el as HTMLElement).offsetHeight];
  }));
  expect(xs.length).toBeGreaterThan(3);
  expect(new Set(xs.map(([x]) => x)).size).toBe(1);
  expect(new Set(xs.map(([, h]) => h))).toEqual(new Set([26]));
});

test('Explorer rows are 22px, the icon sits 6px before the name and test files nest', async ({ page }) => {
  await openExplorer(page);
  const files = page.getByRole('tree', { name: 'Files' });
  const row = files.locator('[data-path="server/src/session/compaction.ts"]');
  expect((await row.boundingBox())!.height).toBe(22);
  const icon = (await row.locator('.lr-icon > .codicon').boundingBox())!;
  const name = (await row.locator('.lr-label').boundingBox())!;
  expect(Math.round(name.x - icon.x - icon.width)).toBe(6);
  await expect(files.locator('[data-path="server/src/session/build.test.ts"]')).toHaveCount(0);
  await files.locator('[data-path="server/src/session/build.ts"] .ex-twistie').click();
  await expect(files.locator('[data-path="server/src/session/build.test.ts"]')).toHaveAttribute('aria-level', '5');
});

// Settings, Usage and MCP put the title, section headers and row labels on one left edge, and the Usage axis names the month.
test('Settings, Usage and MCP share one left edge', async ({ page }) => {
  const left = async (l: Locator) => Math.round((await l.first().boundingBox())!.x);
  await screens.settings(page);
  const edge = await left(page.locator('.page-hero h1'));
  expect(await left(page.locator('.st-group .sh-head'))).toBe(edge);
  expect(await left(page.locator('.st-row .st-label'))).toBe(edge);
  await screens.usage(page);
  expect(await left(page.locator('.page-hero h1'))).toBe(edge);
  expect(await left(page.locator('.usage .sh-head'))).toBe(edge);
  expect(await left(page.locator('.usage-limit-label'))).toBe(edge);
  await expect(page.locator('.usage-axis').first()).toHaveText(/\d+ [A-Z][a-z]{2}.*\d+ [A-Z][a-z]{2}/);
  await screens.mcp(page);
  expect(await left(page.locator('.mcp-bar h2'))).toBe(edge);
  expect(await left(page.locator('.mcp-tr:not(.mcp-th) .c-name'))).toBe(edge);
});

test('wiki shows a search field and claim rows show More only on hover', async ({ page }) => {
  await screens.wiki(page);
  await expect(page.getByRole('textbox', { name: 'Search the wiki' })).toBeVisible();
  await page.locator('.wk-rows .lr').filter({ hasText: 'Release process' }).click();
  const claim = page.locator('.wk-item .lr').filter({ hasText: 'The release owner posts' });
  await page.mouse.move(0, 0);
  await expect(claim.getByRole('button', { name: 'More' })).toBeHidden();
  await claim.hover();
  await expect(claim.getByRole('button', { name: 'More' })).toBeVisible();
  await expect(page.locator('.wk-item .lr').filter({ hasText: 'A hotfix' }).getByRole('button', { name: 'Approve' })).toBeVisible();
});

test('Source control puts the message, title and section chevrons on one edge and every row label on another', async ({ page }) => {
  await screens['source-control'](page);
  const x = (l: Locator) => l.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().x)));
  const title = (await x(page.locator('.scm-head .sh-label')))[0];
  expect(await x(page.locator('.scm-commit textarea'))).toEqual([title]);
  expect(new Set(await x(page.locator('.scm-commit .ui-split, .scm-commit button').first()))).toEqual(new Set([title]));
  expect(new Set(await x(page.locator('.scm .sh:not(.scm-head) .codicon').first()))).toEqual(new Set([title]));
  const labels = await x(page.locator('.scm .lr .lr-label'));
  expect(labels.length).toBeGreaterThan(4);
  expect(new Set(labels).size).toBe(1);
});
