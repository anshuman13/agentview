// What the stub answers with STUB_LARGE=1 (`desktop-test.sh --stub --large`): the tool pages with about a year of use.
// Every value is generated from its index, with very long names, words without spaces and empty fields among them.
type Get = Record<string, (u: URL) => unknown>;
type Page = Record<string, unknown>;
type Row = Record<string, unknown>;

const DAY = 86_400_000;
const WORDS = 'store export route login session report queue cache region price stock order sync parser review'.split(
  ' ',
);
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
const ago = (days: number) => ymd(Date.now() - days * DAY);
const list = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));
const words = (i: number, n: number) => list(n, (k) => WORDS[(i * 7 + k * 3 + (i >> 3)) % WORDS.length]).join(' ');
// Every 25th name is far too long for its row, every 40th is one word without a space.
const name = (i: number) => (i % 40 === 7 ? words(i, 30).replaceAll(' ', '_') : words(i, i % 25 === 3 ? 40 : 4));
const symbol = (i: number) => `SYM${i}`;

const holding = (first: Row) => (i: number) => ({
  ...first,
  symbol: symbol(i),
  name: name(i),
  quantity: 5 + i,
  costLocal: 1000 + i * 90,
  valueLocal: 1100 + i * 85,
  valueNok: 12_000 + i * 900,
  day: ago(0),
});

const TYPES = ['buy', 'buy', 'dividend', 'sell', 'fee'];
const txn = (first: Row) => (i: number) => ({
  ...first,
  key: `L${i}`,
  date: ago(Math.floor(i / 8)),
  type: TYPES[i % TYPES.length],
  symbol: symbol(i % 150),
  name: name(i % 150),
  quantity: 1 + (i % 20),
  amount: -100 - i,
  amountNok: -1100 - i,
});

const watched = (i: number) => ({ ...held(i), source: 'user', added: '2026-01-05' });
const held = (i: number) => ({
  symbol: symbol(i),
  name: name(i),
  conid: 9000 + i,
  exchange: 'NASDAQ',
  secType: 'STK',
  currency: 'USD',
});
const quote = (i: number) => ({
  symbol: symbol(i),
  last: 100 + i,
  at: Date.now() - 3_600_000,
  dayAbs: (i % 5) - 2,
  dayPct: ((i % 5) - 2) / 2,
  ytdPct: (i % 60) - 20,
  high52: 130 + i,
  low52: 70 + i,
  divYield: null,
  hv: 24.5,
  iv: 27.1,
});
const closes = (i: number) => list(92, (d) => ({ day: ago(91 - d), close: 100 + i + 5 * Math.sin(d / 9) }));

const bySymbol = <T>(n: number, make: (i: number) => T) =>
  Object.fromEntries(list(n, (i) => [symbol(i), make(i)] as const));

const KINDS = ['flight', 'hotel', 'train', 'activity'];
const planItem = (i: number) => ({
  id: `lp${i}`,
  day: ago(-30 - Math.floor(i / 6)),
  kind: KINDS[i % 4],
  start: `${String(8 + (i % 12)).padStart(2, '0')}:00`,
  end: '',
  title: name(i),
  place: i % 3 ? words(i, 2) : '',
  ref: `REF${i}`,
});
const trip = (i: number) => ({
  id: `lt${i}`,
  name: name(i),
  from: ago(i * 9 - 60),
  to: ago(i * 9 - 63),
  notes: i % 4 ? '' : words(i, 40),
  createdAt: Date.now() - 300 * DAY,
  plan: list(i % 5, planItem),
  checklist: [],
});
// The trip with a long plan is the newest upcoming one.
const longTrip = () => ({
  ...trip(1),
  id: 'long',
  name: 'Long trip',
  from: ago(-30),
  to: ago(-55),
  plan: list(150, planItem),
  checklist: list(60, (i) => ({ id: `lc${i}`, text: name(i), done: i % 3 === 0 })),
});
const receipt = (i: number) => ({
  id: `lr${i}`,
  tripId: i < 150 ? 'long' : `lt${i % 79}`,
  file: `${i}.pdf`,
  name: `${i}.pdf`,
  mime: 'application/pdf',
  merchant: name(i),
  amount: 40 + i,
  currency: 'EUR',
  date: ago(-30),
  category: 'Food',
  note: '',
  read: 'done',
  addedAt: Date.now() - DAY,
});

const CHECKS = ['success', 'failure', 'pending', 'none'];
const pull = (i: number) => ({
  number: 1000 - i,
  title: name(i),
  author: i % 4 ? `author-${i % 9}` : 'me',
  branch: words(i, 3).replaceAll(' ', '-'),
  draft: i % 6 === 0,
  review: i % 3 ? '' : 'APPROVED',
  checks: CHECKS[i % 4],
  updatedAt: new Date(Date.now() - i * 3_600_000).toISOString(),
  url: `https://github.com/o/r/pull/${1000 - i}`,
  sha: '',
  additions: i * 3,
  deletions: i,
  mine: i % 4 === 0,
  reviewRequested: i % 5 === 1,
  repo: '/repo',
});
const pullDetail = () => ({
  body: list(12, (i) => `${words(i, 30)}.`).join('\n\n'),
  checks: list(40, (i) => ({ name: `check ${i} ${words(i, 3)}`, state: CHECKS[i % 3] })),
  reviews: list(300, (i) => ({ author: `author-${i % 9}`, state: 'COMMENTED', body: `${name(i)}\n${words(i, 60)}` })),
  files: list(200, (i) => ({ path: `src/${words(i, 4).replaceAll(' ', '/')}/${i}.ts`, additions: i, deletions: 2 })),
  commits: list(80, (i) => ({ oid: `${i}`.padStart(40, 'a'), message: name(i) })),
});

const tool = (server: number) => (i: number) => ({
  name: `tool_${server}_${i}_${words(i, 2).replaceAll(' ', '_')}`,
  description: words(server + i, i % 9 === 4 ? 120 : 14),
  readOnly: i % 2 === 0,
  inputSchema: {
    type: 'object',
    properties: { query: { type: 'string', description: words(i, 12) }, limit: { type: 'number' } },
    required: ['query'],
  },
});
const server = (i: number) => ({
  name: i % 20 === 7 ? name(7) : `server-${i}-${words(i, 1)}`,
  status: i % 9 === 4 ? 'failed' : i % 9 === 5 ? 'needs-auth' : 'connected',
  scope: i % 3 ? 'user' : 'project',
  type: i % 2 ? 'stdio' : 'http',
  command: `/usr/local/bin/${words(i, 2).replaceAll(' ', '-')} --stdio`,
  ...(i % 9 === 4 ? { error: words(i, 60) } : {}),
  tools: list(i === 13 ? 400 : 40, tool(i)),
});

// A point each half hour and a day's tokens, a year back.
const usageOf = (account: Row) => ({
  ...account,
  series: list(365 * 48, (i) => ({
    at: Date.now() - (365 * 48 - i) * 1_800_000,
    fiveHour: i % 100,
    week: (i / 40) % 100,
  })),
  days: list(30, (i) => ({ day: ago(29 - i), input: 1e5 + i, output: 5e4 + i * 9, cacheWrite: 2e5, cacheRead: 3e6 })),
});

export function largeGet(base: Get): Get {
  const of = (path: string, u: URL) => base[path]?.(u) as Page;
  const firstOf = (page: Page, key: string) => (page[key] as Row[])[0] ?? {};
  return {
    '/api/finance': (u) => {
      const page = of('/api/finance', u);
      return {
        ...page,
        holdings: list(150, holding(firstOf(page, 'holdings'))),
        txns: list(3000, txn(firstOf(page, 'txns'))),
      };
    },
    '/api/finance/market': (u) => ({
      ...of('/api/finance/market', u),
      watchlist: list(300, watched),
      quotes: bySymbol(300, quote),
      closes: bySymbol(300, closes),
    }),
    '/api/travel': () => ({ trips: [longTrip(), ...list(79, trip)], receipts: list(400, receipt), home: '' }),
    '/api/gh/prs': () => list(200, pull),
    '/api/gh/pr/999': pullDetail,
    '/api/memory/folders': () =>
      ['agentview', 'novel-reader', 'demo-shop'].map((n, i) => ({
        path: `/Users/me/work/${n}`,
        files: memoryFiles(n)
          .slice(0, 3 - i)
          .map(({ path, name, description }) => ({ path, name, description })),
      })),
    '/api/memory': (u) => memoryFiles((u.searchParams.get('folder') ?? '').split('/').pop() ?? ''),
    '/api/sketches': () =>
      list(300, (i) => ({
        name: `${i}-${name(i)}.html`,
        path: `.agentview/sketches/${i}.html`,
        mtime: Date.now() - i * DAY,
      })),
    '/api/mcp/probe': () => list(60, server),
    '/api/mcp/groups': () => ({}),
    '/api/usage': (u) => ({ accounts: (of('/api/usage', u).accounts as Row[]).map(usageOf) }),
  };
}

// The hub's answer with memories of every kind the Memory page shows: waiting, pinned, saved from your words, old,
// contested and retired.
export function memories() {
  const now = Date.now();
  const said = { id: 'chat-1', title: 'Fix the login bug' };
  const row = (id: string, days: number, text: string, more: Record<string, unknown> = {}, profile = 'work') => {
    const at = now - days * DAY;
    const fields = { text, at, sources: '[]', added_by: 'you', ...more };
    return { table: 'facts', id, profile, version: 1, updated_at: at, deleted: false, fields, field_times: {} };
  };
  const chat = { added_by: `claude:${said.id}`, sources: JSON.stringify([{ kind: 'chat', label: said.title }]) };
  return [
    row('learn:1', 0, 'Runs the full test suite before every push, also for changes to docs.', {
      ...chat,
      state: 'proposed',
      why: 'always run everything before you push',
    }),
    row('learn:2', 1, 'Prefers European hosting for new services.', { ...chat, state: 'proposed' }, 'personal'),
    row('m1', 40, 'Keep commits small: one change each, pushed as it lands.', { pinned: now - 30 * DAY }),
    row('said:1', 1, 'Any task that takes more than ten seconds runs in the background.', chat),
    row('m2', 6, 'Answer the direct question first, then start, stop or change work.'),
    row(
      'm3',
      12,
      'Ask questions as plain text in the chat, so they can be answered in the normal message box, and end the message with the question when it asks for approval.',
    ),
    row('m4', 20, 'Deploys go out on weekdays before 15:00.', {
      contested: JSON.stringify({ by: 'you', at: now - DAY, note: 'Fridays are off now' }),
    }),
    row('m5', 130, 'The staging database is reset every Monday morning.'),
    row('m6', 3, 'Meal suggestions say where, when it is open and what it costs.', {}, 'personal'),
    row('m7', 9, 'Books morning trains with a table seat.', {}, 'personal'),
    row('m8', 60, 'Use the old release checklist.', { state: 'retired' }),
  ];
}

function memoryFiles(folder: string) {
  const file = (path: string, name: string, description: string, days: number, rules = false) => ({
    path,
    name,
    description,
    text: `# ${name}\n\n${description}\n\n- Run the checks once before a push.\n- One change per commit.\n`,
    editable: true,
    at: Date.now() - days * DAY,
    rules,
  });
  const own = `/Users/me/.claude/projects/-Users-me-work-${folder}/memory`;
  return [
    file(`/Users/me/work/${folder}/AGENTS.md`, 'AGENTS.md', '', 2, true),
    file(`${own}/releases.md`, 'Releases', 'How a release is made and who is told', 11),
    file(`${own}/test-data.md`, 'Test data', 'Where the sample orders come from', 120),
  ];
}
