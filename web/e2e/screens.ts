import { expect, type Page } from './test';

const noop = () => {
  // A stub: the code under test may call it, and the test has nothing to check there.
};

// The design screens: each opens one screen on the stub. design.e2e.ts shoots them, layout.e2e.ts checks their layout.

const morning = new Date();
morning.setHours(9, 40, 0, 0);
const day = new Date(morning).setHours(0, 0, 0, 0);
export const row = (table: string, id: string, fields: Record<string, unknown>) => ({
  table,
  id,
  profile: 'work',
  updated_at: day,
  version: 1,
  deleted: false,
  field_times: {},
  fields,
});
export const wiki = [
  row('pages', 'p1', {
    title: 'Release process',
    section: 'Engineering',
    summary: 'How a release goes out',
    sort: 1,
    state: 'live',
  }),
  row('pages', 'p2', {
    title: 'On-call',
    section: 'Engineering',
    summary: 'Who is on call and how to page',
    sort: 2,
    state: 'live',
  }),
  row('pages', 'p3', {
    title: 'Hiring plan',
    section: 'Team',
    summary: 'Open roles this quarter',
    sort: 3,
    state: 'live',
  }),
  row('facts', 'f1', {
    text: 'Releases go out on Tuesdays after the payments check.',
    page_id: 'p1',
    heading: 'Steps',
    state: 'live',
    at: day,
  }),
  row('facts', 'f2', {
    text: 'The release owner posts the notes in the team channel.',
    page_id: 'p1',
    heading: 'Steps',
    state: 'live',
    at: day,
  }),
  row('facts', 'f3', {
    text: 'A hotfix skips the Tuesday window.',
    page_id: 'p1',
    heading: 'Exceptions',
    state: 'proposed',
    at: day,
  }),
];
const hour = (h: number) => new Date(morning).setHours(h, 0, 0, 0);
export const tasks = [
  row('items', 't1', { title: 'Ship the release notes', text: '', status: 'open', at: hour(15) }),
  row('items', 't2', { title: 'Review the payments rollout plan', text: '', status: 'open', at: hour(17) }),
  row('items', 't3', { title: 'Ship checklist for the store', text: '', status: 'note', at: null }),
];

export const meetings = [
  row('meetings', 'm1', {
    title: 'Payments sync',
    starts_at: hour(11),
    ends_at: hour(11) + 1_800_000,
    people: 'Kari, Ola, Nina',
  }),
  row('meetings', 'm2', { title: 'Release review', starts_at: hour(14), ends_at: hour(15), people: 'Ola, Per' }),
  row('meetings', 'm3', {
    title: 'Team standup',
    starts_at: hour(9) - 86_400_000,
    ends_at: hour(9) - 86_400_000 + 900_000,
    people: 'Kari, Ola, Nina, Per',
    summary: 'Release moves to Tuesday.',
  }),
  // Two check-ins a day for three days: routine, so each day folds them into one row.
  ...[0, 1, 2].flatMap((d) =>
    [9, 16].map((h) =>
      row('meetings', `c${d}-${h}`, {
        title: h < 12 ? 'Morning check-in' : 'Afternoon check-in',
        starts_at: hour(h) + d * 86_400_000,
        ends_at: hour(h) + d * 86_400_000 + 900_000,
        people: 'Kari, Ola',
      }),
    ),
  ),
];
export const jobs = [
  row('jobs', 'j1', { name: 'Morning briefing', schedule: 'weekdays 08:00', prompt: 'Summarise my day', enabled: 1 }),
  row('jobs', 'j2', {
    name: 'Dependency check',
    schedule: 'weekly mon 09:00',
    prompt: 'Check for outdated packages',
    enabled: 0,
  }),
];

// Planning board cards: a long title, one card with every field, one with none, Building over its limit of 2, a
// Done card from last month the period hides, and Dropped (hidden by default) for the rail.
const card = (id: string, board: string, order: number, title: string, fields: Record<string, unknown> = {}) =>
  row('items', id, { title, text: '', status: 'card', board, board_order: order, at: null, ...fields });
const APP = '/code/notes-app';
export const board = [
  card('c1', 'ideas', 0, 'Offline mode for the phone app', {
    repo: APP,
    priority: 3,
    spec: '.agentview/specs/offline.md',
    est_tokens: 400_000,
    chats: 's1',
    tags: 'mobile sync',
  }),
  card('c2', 'ideas', 1, 'Print styles'),
  card(
    'c3',
    'planned',
    0,
    'Stream large archive imports in chunks instead of loading the whole file into memory at once, with progress',
    { repo: APP, est_tokens: 2_000_000 },
  ),
  card('c4', 'building', 0, 'Search inside attachments', { repo: '/code/search', chats: 's2', est_tokens: 400_000 }),
  card('c5', 'building', 1, 'Faster cold start', { repo: APP, chats: 's3', est_tokens: 200_000 }),
  card('c6', 'building', 2, 'Share sheet', { repo: APP }),
  card('c7', 'check', 0, 'Billing page copy', { repo: '/code/site', spec: '.agentview/specs/billing.md' }),
  card('c8', 'done', 0, 'Export to PDF', { repo: APP }),
  { ...card('c9', 'done', 1, 'Old export'), updated_at: day - 40 * 86_400_000 },
  card('c10', 'dropped', 0, 'Old sync protocol'),
];
const t = (n: number) => ({ input: n / 4, output: n / 4, cacheWrite: n / 4, cacheRead: n / 4 });
export const boardInfo = {
  c1: { tokens: t(120_000), spec: { done: 4, total: 7 } },
  c4: { tokens: t(320_000) },
  c5: { tokens: t(260_000) },
  c7: { tokens: t(0), spec: { missing: true } },
};

// The board view row with some choices changed: the List layout, or rows by repo.
export const boardView = (view: Record<string, unknown>) =>
  row('briefs', 'board-view', {
    kind: 'board-view',
    text: JSON.stringify(view),
    rows: null,
    from_at: null,
    to_at: null,
  });

export async function boardPage(page: Page, rows: unknown[] = board) {
  await page.route('**/api/board/specs*', (r) => r.fulfill({ json: ['.agentview/specs/offline.md'] }));
  await page.route('**/api/board', (r) => r.fulfill({ json: boardInfo }));
  await codexList(page, 'today', rows);
  await page.getByRole('treeitem', { name: 'Board', exact: true }).first().click();
  await expect(page.locator('.wk.bd')).toBeVisible();
}

export async function codexList(page: Page, list: string, rows: unknown[] = [...wiki, ...tasks]) {
  await page.clock.setFixedTime(morning);
  await page.route('**/api/assistant/changes*', (r) => r.fulfill({ json: { version: 5, changes: rows } }));
  await page.goto('/?view=assistant');
  if (list === 'Routines') {
    // Routines has no sidebar row: the palette opens it.
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    // A slow first open can take a second event, whose reset may land after the fill: fill again until the row shows.
    const row = palette.getByRole('option', { name: 'Codex: Routines' }).first();
    await expect(async () => {
      if (!(await palette.isVisible())) await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
      await palette.getByRole('textbox').fill('Codex: Routines', { timeout: 1000 });
      await expect(row).toBeVisible({ timeout: 1000 });
    }).toPass();
    await row.click();
  } else if (list !== 'today') await page.getByRole('treeitem', { name: list, exact: true }).first().click();
}

async function settingsData(page: Page) {
  await page.route('**/api/openrouter', (r) =>
    r.fulfill({
      json: {
        hasKey: true,
        maskedKey: 'sk-...4f2a',
        default: 'sonnet',
        models: {
          opus: 'anthropic/claude-opus',
          sonnet: 'anthropic/claude-sonnet',
          haiku: 'anthropic/claude-haiku',
          fable: '',
        },
      },
    }),
  );
  await page.route('**/api/settings', (r) =>
    r.fulfill({
      json: {
        deploy: false,
        accountLabels: { main: 'Account 1', alt: 'Account 2', alt2: 'Account 3' },
        defaultProvider: 'claude',
        featureUse: true,
        providers: [
          { id: 'claude', label: 'Claude', modelSet: 'claude', enabled: true },
          { id: 'openrouter', label: 'OpenRouter', modelSet: 'openrouter', enabled: true },
          { id: 'codex', label: 'Codex', modelSet: 'codex', enabled: true },
        ],
      },
    }),
  );
}

const usageDay = (i: number) => ({
  day: new Date(Date.UTC(2026, 10, 6 + i)).toISOString().slice(0, 10),
  input: 20000 + (i % 5) * 9000,
  output: 8000 + (i % 3) * 4000,
  cacheWrite: 30000 + (i % 4) * 10000,
  cacheRead: 200000 + (i % 7) * 60000,
});
const usageSeries = Array.from({ length: 28 }, (_, i) => ({
  at: morning.getTime() - (27 - i) * 6 * 3_600_000,
  fiveHour: (i * 17) % 90,
  week: 10 + i * 1.5,
}));
const usageReport = {
  accounts: [
    {
      account: 'main',
      name: 'Account 1',
      latest: {
        at: morning.getTime(),
        fiveHour: { pct: 39, resetsAt: morning.getTime() + 2 * 3_600_000 },
        week: { pct: 48, resetsAt: morning.getTime() + 3 * 86_400_000 },
        models: [{ name: 'seven_day_opus', pct: 92, resetsAt: morning.getTime() + 3 * 86_400_000 }],
      },
      series: usageSeries,
      days: Array.from({ length: 30 }, (_, i) => usageDay(i)),
    },
    {
      account: 'codex',
      name: 'Codex',
      latest: { at: morning.getTime(), fiveHour: { pct: 12, resetsAt: null }, models: [] },
      series: [],
      days: Array.from({ length: 30 }, (_, i) => usageDay(i + 3)),
    },
  ],
};

async function mcpData(page: Page) {
  const tools = [
    { name: 'search_issues', description: 'Search issues' },
    { name: 'create_issue', description: 'Create an issue' },
  ];
  await page.route('**/api/mcp/probe*', (r) =>
    r.fulfill({
      json: [
        { name: 'github', status: 'connected', scope: 'user', type: 'stdio', command: 'npx github-mcp', tools },
        {
          name: 'linear',
          status: 'connected',
          scope: 'user',
          type: 'http',
          command: 'https://mcp.linear.app/sse',
          tools,
        },
        {
          name: 'postgres',
          status: 'failed',
          scope: 'project',
          type: 'stdio',
          command: 'pg-mcp',
          error: 'Connection refused',
        },
        { name: 'notes', status: 'needs-auth', scope: 'local', type: 'http', command: 'https://notes.example.com/mcp' },
      ],
    }),
  );
  await page.route('**/api/mcp/groups*', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/mcp/connectors*', (r) => r.fulfill({ json: [] }));
  await page.route('**/api/mcp/icon*', (r) => r.fulfill({ status: 404, body: '' }));
}

export const loginOld =
  'import { find } from "./users";\n\n// Signs the user in.\nexport function login(id: string) {\n  const ttl = 60;\n  return find(id);\n}\n';
export const loginNew =
  'import { find } from "./users";\n\n// Signs the user in for an hour.\nexport function login(id: string) {\n  const ttl = 3600;\n  const user = find(id);\n  return { user, ttl };\n}\n';

export async function openCode(page: Page) {
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: loginNew, original: loginOld } }),
  );
  await page.goto('/');
  await page.locator('.activitybar [data-view="changes"]').click();
  await page.locator('.scm-file').filter({ hasText: 'login.ts' }).click();
  await expect(page.locator('.cd-pane .cm-editor').first()).toBeVisible();
  await page.mouse.move(640, 790);
}

const d = (name: string) => ({ name, dir: true, hidden: false });
const fl = (name: string) => ({ name, dir: false, hidden: false });
export const tree: Record<string, unknown[]> = {
  '': [d('server'), d('web'), fl('.gitignore'), fl('package.json'), fl('README.md')],
  server: [d('src'), fl('tsconfig.json')],
  'server/src': [d('session'), fl('index.ts')],
  'server/src/session': [
    fl('build.test.ts'),
    fl('build.ts'),
    fl('chatMentions.test.ts'),
    fl('chatMentions.ts'),
    fl('compaction.ts'),
    fl('a-rather-long-file-name-for-the-session-store-migration.ts'),
    fl('styles.css'),
  ],
};

// Answers `pathname` with the stub's JSON changed by `change`. A request the app aborted (a newer poll replaced it)
// has a disposed response, and is left unanswered.
export async function patchJson<T>(page: Page, pathname: string, change: (json: T) => unknown) {
  await page.route(
    (u) => u.pathname === pathname,
    async (r) => {
      const json = await r
        .fetch()
        .then((res) => res.json())
        .catch(() => undefined);
      if (json !== undefined) await r.fulfill({ json: change(json) }).catch(() => undefined);
    },
  );
}

// Two small session files the editor tests open.
export const editorFiles: Record<string, string> = {
  'server/src/session/compaction.ts': 'export const limit = 10;\n',
  'server/src/session/chatMentions.ts': 'export const mentions = [];\n',
};

export async function openExplorer(page: Page, dirs = tree) {
  await page.route(
    (u) => u.pathname === '/api/dir',
    (r) => r.fulfill({ json: dirs[new URL(r.request().url()).searchParams.get('path') ?? ''] ?? [] }),
  );
  await page.goto('/');
  await page.locator('.activitybar [data-view="explorer"]').click();
  // The editor starts its tabs from the chat's recent files (the stub's src/login.ts) once it loads, and Open editors
  // shows them after its double-click delay; the tree moves down a row then, so a row click before it can hit the
  // row above.
  await expect(page.locator('.ex-editors [data-path="src/login.ts"]')).toBeVisible();
  const files = page.getByRole('tree', { name: 'Files' });
  for (const p of ['server', 'server/src', 'server/src/session']) {
    const row = files.locator(`[data-path="${p}"]`);
    if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  }
  const nested = files.locator('[data-path="server/src/session/build.ts"]');
  if ((await nested.getAttribute('aria-expanded')) === 'true') await nested.locator('.lr-twistie').click();
  await expect(files.locator('[data-path="server/src/session/compaction.ts"]')).toBeVisible();
  await page.mouse.move(640, 790);
}

async function openTerminal(page: Page) {
  await page.route(
    (u) => u.pathname === '/api/terms',
    (r) =>
      r.fulfill({
        json: [
          { id: 'k1', name: 'zsh' },
          { id: 'k2', name: 'bun test' },
        ],
      }),
  );
  await page.routeWebSocket((u) => u.pathname === '/ws' && u.searchParams.has('term'), noop);
  await openCode(page);
  await page.evaluate(() => window.dispatchEvent(new Event('agentview:terminal')));
  await expect(page.locator('.term-tab').filter({ hasText: 'bun test' })).toHaveCount(1);
}

async function openBrowser(page: Page) {
  await page.routeWebSocket(
    (u) => u.pathname === '/ws' && u.search.includes('chrome'),
    (ws) => {
      ws.onMessage(noop);
      ws.send(JSON.stringify({ t: 'state', state: 'on' }));
      ws.send(
        JSON.stringify({
          t: 'tabs',
          tabs: [{ id: 'a', url: 'http://localhost:5173/settings', title: 'Dev app' }],
          current: 'a',
          pinned: null,
        }),
      );
    },
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Switch between the file and the browser' }).click();
  await expect(page.getByRole('textbox', { name: 'Address' })).toHaveValue('http://localhost:5173/settings');
  await page.mouse.move(640, 790);
}

// Opens the command palette, retrying the event until the app's listener is up.
export async function showPalette(page: Page) {
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
    await expect(palette).toBeVisible({ timeout: 500 });
  }).toPass();
  return palette;
}

async function openPalette(page: Page) {
  await page.goto('/');
  await showPalette(page);
}

export const screens: Record<string, (page: Page) => Promise<void>> = {
  'source-control': async (page) => {
    await page.goto('/');
    await page.locator('.activitybar [data-view="changes"]').click();
    await expect(
      page.locator('.sidebar').getByText('Keep the user signed in for an hour after login').first(),
    ).toBeVisible();
  },
  'source-control-graph': async (page) => {
    await page.addInitScript(() => localStorage.setItem('agentview.graphChanges', 'true'));
    await screens['source-control'](page);
    await expect(page.locator('.graph-row').filter({ hasText: 'Merge branch' })).toBeVisible();
    await expect(page.locator('.graph-stat').first()).toContainText('+');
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
    await page.locator('.scm .ph').hover();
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
    // The builds under a chat load after the list and fold behind its twistie; "Build: e2e suite" also contains the
    // text, so match it exactly.
    await page.locator('.sidebar .chat-row .lr-twistie:not(:empty)').first().click();
    await expect(page.locator('.sidebar').getByText('e2e suite', { exact: true })).toBeVisible();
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
    await page.locator('.codex-bar .hs-field').click();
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
    await expect(page.getByRole('button', { name: 'Appearance', exact: true })).toBeVisible();
  },
  'settings-appearance': async (page) => {
    await screens.settings(page);
    await page.getByRole('button', { name: 'Appearance', exact: true }).click();
    await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible();
  },
  'settings-about': async (page) => {
    await screens.settings(page);
    await page.getByRole('button', { name: 'About', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Mac name' })).toBeVisible();
  },
  'settings-models': async (page) => {
    await settingsData(page);
    await page.goto('/?page=settings');
    await page.getByRole('button', { name: 'Models', exact: true }).click();
    const models = page.getByText('OpenRouter', { exact: true }).first();
    await models.scrollIntoViewIfNeeded();
    await expect(page.getByRole('radiogroup', { name: 'New chats' })).toBeVisible();
  },
  'settings-models-native': async (page) => {
    const id = 'sample/chat:free';
    await page.route('**/api/openrouter/native', (route) =>
      route.fulfill({
        json: {
          hasKey: true,
          favorites: [id],
          selection: { id, billing: 'free' },
          catalog: {
            stale: false,
            fetchedAt: Date.now(),
            models: [{ id, billing: 'free', tools: true, context: 8192 }],
          },
        },
      }),
    );
    await screens['settings-models'](page);
    await page.getByRole('button', { name: 'Configure', exact: true }).click();
    await expect(page.getByText('sample/chat:free · Free · Tools · Context 8192')).toBeVisible();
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
  'usage-tokens': async (page) => {
    await screens.usage(page);
    await page.locator('.sr-nav', { hasText: 'Tokens per day' }).click();
    await expect(page.locator('.usage-tokens .chart-bars')).toBeVisible();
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
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('agentview:palette')));
      await expect(palette).toBeVisible({ timeout: 500 });
    }).toPass();
    await page.keyboard.type('Open on Phone');
    await palette
      .getByRole('option', { name: /Open on Phone/ })
      .first()
      .click();
    await expect(page.locator('.connect-qr')).toBeVisible();
  },
  wiki: async (page) => {
    await codexList(page, 'Library');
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
    await page.locator('.codex-bar').getByRole('button', { name: 'More' }).click();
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
    await page.route(
      (u) => u.pathname === '/api/files',
      (r) =>
        r.fulfill({
          json: [
            'src/login.ts',
            'src/session/store.ts',
            'src/users.ts',
            'README.md',
            'src/' + 'deeply-nested-folder/'.repeat(4) + 'a-file-with-a-name-long-enough-to-be-cut-in-the-switcher.ts',
          ],
        }),
    );
    await page.goto('/');
    await expect(page.locator('.sidebar')).toBeVisible();
    // The sidebar paints before the shortcut listener's effect runs, so a press can land with nothing listening.
    await expect(async () => {
      await page.keyboard.press('Meta+p');
      await expect(page.getByRole('dialog', { name: 'Go to file' })).toBeVisible({ timeout: 1000 });
    }).toPass();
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
  jobs: (page) => codexList(page, 'Routines'),
  'jobs-list': (page) => codexList(page, 'Routines', [...wiki, ...tasks, ...jobs]),
  board: async (page) => {
    await boardPage(page);
    await expect(page.locator('[data-card]').first()).toBeVisible();
  },
  'board-empty': (page) => boardPage(page, wiki),
  'board-list': async (page) => {
    await boardPage(page, [...board, boardView({ layout: 'list' })]);
    await expect(page.locator('.bd-row').first()).toBeVisible();
  },
  'board-lanes': async (page) => {
    await boardPage(page, [...board, boardView({ rows: 'repo' })]);
    await expect(page.locator('[data-card]').first()).toBeVisible();
  },
  'board-display': async (page) => {
    await boardPage(page);
    await page.getByRole('button', { name: 'Display' }).click();
    await expect(page.getByRole('dialog', { name: 'Display' })).toBeVisible();
  },
  finance: async (page) => {
    await page.addInitScript(() => localStorage.setItem('av.finance.portfolio', 'shown'));
    await page.goto('/?page=finance&view=portfolio');
    await expect(page.locator('.fn-overview .st-value')).toBeVisible();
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
    await expect(page.locator('.fn-personal .st').first()).toBeVisible();
  },
  travel: async (page) => {
    await page.goto('/?page=travel');
    await expect(page.locator('.tv-page .tl').first()).toBeVisible();
  },
  'travel-empty': async (page) => {
    await page.route('**/api/travel', (r) => r.fulfill({ json: { trips: [], receipts: [] } }));
    await page.goto('/?page=travel');
    await expect(page.getByText('No trips yet', { exact: false })).toBeVisible();
  },
  'travel-archived': async (page) => {
    const past = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
    const old = { id: 'a1', name: 'Team offsite', from: past(60), to: past(58), notes: '', createdAt: 0 };
    await page.route('**/api/travel', (r) => r.fulfill({ json: { trips: [old], receipts: [] } }));
    await page.goto('/?page=travel');
    await expect(page.getByText('No upcoming trips')).toBeVisible();
  },
  'travel-list': async (page) => {
    await screens.travel(page);
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.locator('.tv-row').first()).toBeVisible();
  },
  'travel-receipts': async (page) => {
    await screens.travel(page);
    await page.locator('.sr-nav', { hasText: 'Receipts' }).click();
    await expect(page.locator('.tv-total')).toBeVisible();
  },
  sketches: async (page) => {
    await page.goto('/?page=sketches');
    await expect(page.locator('.page .pane-body')).toBeVisible();
  },
};
