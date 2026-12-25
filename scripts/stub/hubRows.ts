// The hub rows of the stub: a working week of invented people and shops, dated from now. hubLarge.ts adds a year of use.
import { TABLES } from '../../shared/tables';

export type Fields = Record<string, string | number | null>;
export type HubRow = {
  table: string;
  id: string;
  profile: 'work' | 'personal';
  updated_at: number;
  fields: Fields;
  field_times: Record<string, number>;
};
type More = { profile?: HubRow['profile']; times?: Record<string, number>; made?: number };

const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
const NOW = Date.now();
export const back = (days: number) => NOW - days * DAY;

// A clock time so many days from today, on this Mac's clock.
export function at(days: number, clock = '00:00') {
  const [h, m] = clock.split(':').map(Number);
  const d = new Date(NOW);
  d.setHours(h, m, 0, 0);
  d.setDate(d.getDate() + days);
  return d.getTime();
}
// As `at`, but never on a weekend: a past day goes back to Friday and a coming one on to Monday.
export function workday(days: number, clock: string) {
  const weekday = new Date(at(days)).getDay();
  const past = days < 0;
  const move = weekday === 6 ? (past ? -1 : 2) : weekday === 0 ? (past ? -2 : 1) : 0;
  return at(days + move, clock);
}

// Every column has a value and its time, as in the real hub, so a second sync of the row changes nothing.
export function row(table: string, id: string, updated: number, fields: Fields, more: More = {}): HubRow {
  const made = Math.round(more.made ?? updated);
  const columns = TABLES[table] ?? [];
  const unknown = Object.keys(fields).filter((f) => !columns.includes(f));
  if (unknown.length) throw new Error(`${table} has no column ${unknown.join(', ')}`);
  return {
    table,
    id,
    profile: more.profile ?? 'work',
    updated_at: Math.round(updated),
    fields: Object.fromEntries(columns.map((c) => [c, fields[c] ?? null])),
    field_times: { ...Object.fromEntries(columns.map((c) => [c, made])), ...more.times },
  };
}

const ADA = 'Ada Lovelace';
const GRACE = 'Grace Hopper';
const ALAN = 'Alan Turing';
const BARBARA = 'Barbara Liskov';
const EDSGER = 'Edsger Dijkstra';
export const PEOPLE = [ADA, GRACE, ALAN, BARBARA, EDSGER, 'Donald Knuth'];

type Held = {
  people: string[];
  summary?: string;
  decisions?: string[];
  notes?: string;
  others?: [string, string][];
  transcript?: 'done' | 'missing' | 'waiting';
  room?: string;
  mine?: boolean;
  personal?: boolean;
};
export function meeting(id: string, title: string, starts: number, minutes: number, m: Held): HubRow {
  const past = starts + minutes * MIN < NOW;
  const recorded = m.transcript === 'done';
  return row(
    'meetings',
    `cal:${id}`,
    past ? starts + (minutes + 20) * MIN : back(2),
    {
      title,
      starts_at: new Date(starts).toISOString(),
      ends_at: new Date(starts + minutes * MIN).toISOString(),
      people: JSON.stringify(m.people),
      calendar_url: `https://meet.example.com/${id}`,
      organizer_me: m.mine ? 1 : 0,
      room: m.room ?? null,
      recorded_ms: recorded ? (minutes - 3) * MIN : null,
      transcript: m.transcript ?? null,
      summary: m.summary ?? null,
      notes: m.notes ?? null,
      decisions: m.decisions ? JSON.stringify(m.decisions) : null,
      others: m.others ? JSON.stringify(m.others.map(([who, what]) => ({ who, what }))) : null,
      links: recorded ? JSON.stringify([{ title: 'Transcript', url: `https://docs.example.com/${id}` }]) : null,
    },
    { profile: m.personal ? 'personal' : 'work' },
  );
}

const SYNC = 'Weekly platform sync';
const ROLLOUT = 'Store rollout';
const DESIGN = 'Design review';
const STANDUP = 'Team standup';
const ONE = '1:1 with Grace';
const NUMBERS = 'Monthly numbers';
const TEAM = [ADA, GRACE, ALAN, EDSGER];
const STORES = [ADA, BARBARA, EDSGER];
// The live meeting began ten minutes ago, on a five-minute mark.
const LIVE = Math.floor((NOW - 10 * MIN) / (5 * MIN)) * 5 * MIN;

// Three later decisions change an earlier one of their series: the import's hour, the rollout's share and the links.
const meetings = () => [
  meeting('platform-1', SYNC, workday(-15, '10:00'), 45, {
    people: TEAM,
    room: 'Room Fjord',
    transcript: 'done',
    summary:
      'The team planned the weeks around the holidays.\n\n- The import has to end before the shops open\n- Nobody is on call alone\n\n**Open questions**\n- Who can restart the import from home?',
    decisions: [
      'Freeze deploys from the 23rd to the 2nd',
      'Move the nightly import to 03:00 so it ends before the shops open',
      'Ada writes the guide for people on call',
    ],
    others: [[ADA, 'Write the guide for people on call']],
  }),
  meeting('platform-2', SYNC, workday(-8, '10:00'), 45, {
    people: TEAM,
    room: 'Room Fjord',
    transcript: 'done',
    summary: 'Search and payments took most of the hour. The new search is faster, but misses words with a hyphen.',
    decisions: [
      'Keep the old search running until the new one has two quiet weeks',
      'Alan reads every change to the payment code before it is merged',
    ],
    others: [
      [ALAN, 'Read the open payment changes'],
      [EDSGER, 'Find words with a hyphen in the new search'],
    ],
  }),
  meeting('platform-3', SYNC, workday(-1, '10:00'), 45, {
    people: TEAM,
    room: 'Room Fjord',
    transcript: 'done',
    mine: true,
    summary:
      'The import ran late on two mornings, so it starts earlier.\n\n- 41 shops opened with old prices on Friday\n- The reports slow the database down\n\nShould the reports move to another hour?',
    decisions: [
      'Start the nightly import at 01:30, since 03:00 was too late for the shops',
      'Buy a second database for the reports',
      'Drop the old label printers in March',
      'Grace owns the status page from January',
    ],
    notes: 'Ask about the price of the second database.',
    others: [[GRACE, 'Take over the status page']],
  }),
  meeting('platform-4', SYNC, workday(6, '10:00'), 45, { people: TEAM, room: 'Room Fjord', mine: true }),
  meeting('rollout-1', ROLLOUT, workday(-12, '13:00'), 60, {
    people: STORES,
    transcript: 'done',
    summary: 'The first shops are chosen. They start small, and Barbara keeps the list.',
    decisions: ['The rollout starts with ten percent of the stores', 'New shops sign up by mail to Barbara'],
    others: [[BARBARA, 'Keep the list of new shops']],
  }),
  meeting('rollout-2', ROLLOUT, workday(-5, '13:00'), 60, {
    people: STORES,
    transcript: 'done',
    summary:
      'The first ten percent went well: two calls for help in a week.\n\n**Open questions**\n- Who trains the shops in the north?\n- Do we need the paper receipts at all?',
    decisions: [
      'The rollout goes to twenty percent of the stores in January',
      'Everyone gets a call on their first day',
      'Edsger writes the training page',
      'Paper receipts stay as a fallback for a month',
      'Opening hours come from the till, never from the sheet',
      'Nothing changes on a Friday afternoon',
    ],
    others: [
      [EDSGER, 'Write the training page'],
      [BARBARA, 'Call the shops on their first day'],
    ],
  }),
  meeting('rollout-3', ROLLOUT, workday(2, '13:00'), 60, {
    people: STORES,
    notes: '- The list for January\n- Training in the north',
  }),
  meeting('design-1', DESIGN, workday(-13, '14:30'), 30, {
    people: [BARBARA, PEOPLE[5]],
    transcript: 'done',
    summary: 'One look for everything that can be clicked.',
    decisions: ['Use one blue for links and buttons'],
  }),
  meeting('design-2', DESIGN, workday(-6, '14:30'), 30, {
    people: [BARBARA, PEOPLE[5]],
    transcript: 'done',
    summary: 'Links were hard to tell from buttons in the test with five shops.',
    decisions: ['Links are underlined and only buttons keep the blue', 'An empty page says in one sentence what to do'],
  }),
  meeting('design-3', DESIGN, workday(1, '14:30'), 30, { people: [BARBARA, PEOPLE[5]] }),
  meeting('standup-1', STANDUP, workday(-1, '09:15'), 15, { people: TEAM }),
  meeting('standup-2', STANDUP, at(0, '09:15'), 15, { people: TEAM }),
  meeting('standup-3', STANDUP, workday(1, '09:15'), 15, { people: TEAM }),
  meeting('grace-1', ONE, workday(-7, '11:00'), 30, { people: [GRACE], transcript: 'missing', mine: true }),
  meeting('grace-2', ONE, LIVE, 45, { people: [GRACE], mine: true, notes: 'Talk about the status page.' }),
  meeting('numbers-1', NUMBERS, workday(-33, '15:00'), 60, {
    people: [ADA, BARBARA, 'Donald Knuth'],
    transcript: 'done',
    summary: 'Sales went up four percent. The daily numbers raise more questions than they answer.',
    decisions: ['Report sales per week and leave out the daily numbers'],
  }),
  meeting('numbers-2', NUMBERS, workday(-3, '15:00'), 60, {
    people: [ADA, BARBARA, 'Donald Knuth'],
    transcript: 'waiting',
  }),
  meeting('interview', 'Customer interview: Nordic Bikes', LIVE + 2 * HOUR, 45, {
    people: [BARBARA, 'Mary Shaw'],
    room: 'Room Birch',
  }),
  meeting('hiring', 'Hiring panel debrief', workday(-9, '16:00'), 30, {
    people: [GRACE, ALAN],
    transcript: 'done',
    summary: 'Both candidates come back for a second talk.',
  }),
  meeting('school', 'Parent evening at school', at(3, '18:00'), 90, { people: ['Mary Shaw'], personal: true }),
];

type Task = Fields & { days?: number };
// `days` is how long ago it was made.
export function task(id: string, title: string, { days = 3, ...fields }: Task, more: More = {}): HubRow {
  const made = back(days);
  const status = more.times?.status ?? made;
  return row(
    'items',
    id,
    Math.max(made, status),
    { title, status: 'open', source: 'capture', ...fields },
    {
      made,
      ...more,
    },
  );
}
const done = (id: string, title: string, when: number, fields: Task = {}) =>
  task(id, title, { ...fields, status: 'done' }, { times: { status: when } });
// For the reply to t-posters.
export const ASK_ALAN = {
  who: 'Alan',
  id: 'U0ALAN',
  question: 'Do you still have last year’s posters? Grace needs them.',
  will: 'I will ask Alan',
  did: 'I asked Alan',
};
const ask = (id: string, title: string, who: string, chat: string, fields: Task) =>
  task(id, title, {
    source: 'slack',
    people: `${who} · ${chat}`,
    source_url: `https://slack.example.com/archives/${chat.replace('#', '')}`,
    group_name: chat === 'DM' ? 'Direct messages' : chat,
    ...fields,
  });
const action = (id: string, title: string, of: string, fields: Task) =>
  task(id, title, { source: 'action', meeting_id: `cal:${of}`, ...fields });

const tasks = () => [
  // Overdue
  task('t-badges', 'Order badges for the new shops', { at: at(-6, '09:00'), days: 12, rolls: 3, priority: 2 }),
  action('t-database', 'Ask for a price on the second database', 'platform-3', { at: at(-1, '15:00'), days: 1 }),
  task('t-receipt', 'Send the hotel receipt to accounting', { at: at(-2), days: 8 }),
  task('t-dentist', 'Book a dentist appointment', { at: at(-3, '09:00'), days: 10 }, { profile: 'personal' }),
  // Today, two without a clock time
  task('t-plan', 'Write the rollout plan for January ~2h', {
    at: at(0, '16:30'),
    priority: 3,
    text: 'The twenty percent from the last meeting, with dates.\n\n- [x] List the shops\n- [x] Ask Edsger about training\n- [ ] Dates per region\n- [ ] Send it to Ada',
  }),
  task('t-printer', 'Call the print shop about the labels ~15m', { at: at(0, '10:30') }),
  task('t-notes', 'Read the notes from the customer interview ~30m', { at: at(0) }),
  task('t-expenses', 'Approve the travel expenses', { at: at(0, '09:00'), text: 'Repeats: every weekday 09:00' }),
  task('t-milk', 'Buy milk and coffee', { at: at(0, '18:00') }, { profile: 'personal' }),
  // Later
  task('t-slides', 'Make the slides for the monthly numbers ~1h', { at: workday(1, '11:00'), priority: 2 }),
  action('t-north', 'Find a trainer for the shops in the north', 'rollout-2', { at: at(2, '09:00'), days: 5 }),
  task('t-hyphen', 'Try the new search with words that have a hyphen', { at: at(3, '14:00') }),
  task('t-week', 'Write the week note', { at: at(5, '15:00'), text: 'Repeats: every friday 15:00' }),
  task('t-plants', 'Water the plants at the office', { at: at(6) }),
  task('t-printers', 'Tell the shops that the old label printers go in March', { at: at(20, '09:00') }),
  task('t-passport', 'Renew the passport', { at: at(41, '09:00'), days: 30 }, { profile: 'personal' }),
  // No date
  task('t-guide', 'Turn the guide for people on call into a checklist', { days: 21 }),
  task('t-lamp', 'Find a better lamp for the desk', { days: 35 }, { profile: 'personal' }),
  ask('t-list', 'Look at the list of shops for January', EDSGER, '#stores', { days: 1 }),
  ask('t-posters', 'Can I get last year’s posters too?', GRACE, 'DM', {
    days: 0.2,
    draft: 'Hi Grace, the new files are under Shared. I will ask Alan for last year’s posters.',
    ask_first: JSON.stringify(ASK_ALAN),
  }),
  ask('t-logo', 'Send the logo in a larger size', 'Mary Shaw', 'DM', {
    days: 2,
    draft: 'Here it is, in two sizes.',
  }),
  // Waiting on others
  task('t-wait-status', 'Waiting on Grace: the login for the status page', { days: 6, people: GRACE }),
  task('t-wait-review', 'Waiting on Alan: a review of the import change', { days: 2, people: ALAN }),
  task('t-wait-contract', 'Waiting for Barbara: the signed contract', { days: 9, people: BARBARA }),
  // To review
  ask('ask-monday', 'Can the rollout start on a Monday?', ADA, '#rollout', {
    status: 'suggested',
    days: 0.1,
    text: 'The shops ask for a date. Can the rollout start on a Monday?',
    draft: 'Yes, Monday works. I will tell the shops today.',
  }),
  ask('ask-room', 'Book a room for the design review', BARBARA, 'DM', { status: 'suggested', days: 0.3 }),
  action('ask-reports', 'Move the reports to another hour', 'platform-3', { status: 'suggested', days: 1 }),
  // Done
  done('d-prices', 'Fix the prices of the 41 shops', Math.max(at(0) + MIN, NOW - 2 * HOUR), {
    priority: 3,
    tags: 'auto-done',
    text: 'Closed by the done check: Grace wrote that every price is right https://slack.example.com/archives/prices',
  }),
  done('d-invite', 'Invite Nordic Bikes to the interview', Math.max(at(0) + MIN, NOW - 4 * HOUR)),
  done('d-calls', 'Write down the two calls for help', workday(-4, '15:20'), {
    source: 'action',
    meeting_id: 'cal:rollout-2',
    days: 5,
  }),
  done('d-colour', 'Pick the blue for the buttons', workday(-7, '12:00'), { days: 13 }),
];

export const REPOS = ['/work/shop-app', '/work/stock-import', '/work/handbook', '/repo'];
type Card = {
  text?: string;
  project?: string;
  repo?: number;
  priority?: number;
  est?: number;
  spec?: string;
  chats?: string;
  moved?: number;
  parent?: string;
};
export const card = (id: string, title: string, board: string, order: number, c: Card = {}): HubRow =>
  row(
    'items',
    id,
    back(c.moved ?? 1),
    {
      title,
      status: 'card',
      source: 'card',
      text: c.text ?? null,
      board,
      board_order: order,
      group_name: c.project ?? null,
      parent: c.parent ?? null,
      priority: c.priority ?? 0,
      repo: c.repo === undefined ? null : (REPOS[c.repo] ?? null),
      est_tokens: c.est ?? null,
      spec: c.spec ? `.mekk/specs/${c.spec}.md` : null,
      chats: c.chats ?? null,
    },
    { made: back((c.moved ?? 1) + 6), times: { board: Math.round(back(c.moved ?? 1)) } },
  );

const project = (id: string, title: string, order: number, text: string | null = null) =>
  row(
    'items',
    id,
    back(2),
    { title, status: 'project', source: 'project', text, board_order: order },
    { made: back(9) },
  );

const cards = () => [
  card('card-offline', 'Let the till work without a network', 'ideas', 1, { project: 'Till', repo: 0 }),
  card('card-voice', 'Search by voice in the shop app', 'ideas', 2, { project: 'Shop app', repo: 0, est: 400_000 }),
  card('card-labels', 'Print labels from the phone', 'ideas', 3, {
    text: 'Pick the products on the shelf and print their prices on the label printer.',
  }),
  card('card-hours', 'Read the opening hours from the till', 'planned', 1, {
    project: 'Opening hours',
    repo: 1,
    priority: 3,
    est: 600_000,
    spec: 'opening-hours',
  }),
  card('card-training', 'A training page for new shops', 'planned', 2, {
    project: 'Handbook',
    repo: 2,
    priority: 1,
    est: 120_000,
  }),
  card('card-memories', 'See what Mordin remembers on the phone', 'planned', 3, {
    text: 'A page with the memories, the newest first, and a search on top.\n\nToday: the phone shows them only one by one, under Settings.\n![Memory](sketch:memory-page/memory-phone)',
    project: 'Handbook',
  }),
  card('card-search', 'The new search finds words with a hyphen', 'building', 1, {
    text: 'A search for "re-order" shows every page with the word, also when it is written as one.\n\nToday: the hyphen splits the word, so the shop app finds nothing.\n![Search](sketch:new-search/search)',
    project: 'Shop app',
    repo: 0,
    priority: 2,
    est: 900_000,
    spec: 'new-search',
    chats: 's1',
  }),
  card('card-import', 'Start the nightly import at 01:30', 'building', 2, {
    project: 'Stock import',
    repo: 1,
    est: 200_000,
    chats: 's3',
  }),
  card('card-links', 'Underline the links and keep blue for buttons', 'check', 1, {
    project: 'Shop app',
    repo: 0,
    est: 150_000,
    spec: 'links',
    chats: 's2',
  }),
  card('card-prices', 'Warn when a shop opens with old prices', 'done', 1, {
    project: 'Till',
    repo: 1,
    est: 300_000,
    moved: 0.05,
  }),
  card('card-queue', 'Keep the sales of an offline day', 'done', 1, { parent: 'card-offline', project: 'Till' }),
  card('card-stock', 'Show the stock as of the last sync', 'building', 2, { parent: 'card-offline', project: 'Till' }),
  card('card-send', 'Send the sales when the network is back', 'planned', 3, {
    parent: 'card-offline',
    project: 'Till',
  }),
  project('project-till', 'Till', 1, 'The till keeps working when the shop has no network.'),
  project('project-app', 'Shop app', 2),
  project('project-hours', 'Opening hours', 3),
  card('card-sheet', 'Read the opening hours from the sheet', 'dropped', 1, { repo: 1, moved: 5 }),
];

// What `/api/board` answers for the cards with a chat or a spec.
export const boardInfo = () => {
  const used = (n: number) => ({ input: n * 0.02, output: n * 0.03, cacheWrite: n * 0.15, cacheRead: n * 0.8 });
  return {
    'card-hours': { tokens: used(0), spec: { done: 0, total: 9 } },
    'card-search': { tokens: used(640_000), spec: { done: 5, total: 12 } },
    'card-import': { tokens: used(260_000) },
    'card-links': { tokens: used(90_000), spec: { done: 4, total: 4 } },
  };
};

export const page = (id: string, section: string, title: string, sort: number, summary: string, days = 3) =>
  row('pages', `page-${id}`, back(days), { title, section, sort, summary });
const pages = () => [
  page('platform', 'Teams', 'Platform team', 1, 'Who does what, and where to ask.'),
  page('store', 'Teams', 'Store team', 2, 'The people who help the shops.'),
  page('rollout', 'Projects', 'Rollout', 1, 'How the shops get the new system.', 5),
  page('import', 'Projects', 'Nightly import', 2, 'Prices and stock, from the suppliers to the shops.', 1),
  page('search', 'Projects', 'New search', 3, 'What the new search does and what is left.', 8),
  page('ada', 'People', ADA, 1, 'Leads the platform team.', 15),
  page('grace', 'People', GRACE, 2, 'Runs the status page.', 1),
  page('releases', 'Practices', 'Releases', 1, 'How a change gets to the shops.', 9),
  page('oncall', 'Practices', 'On call', 2, 'What to do when something breaks at night.', 15),
  page('design', 'Practices', 'Design', 3, 'How the app looks and why.', 6),
  page('meetings', 'Practices', 'Meetings', 4, 'When we meet and when we write instead.', 40),
];

type Source = { kind: string; label: string; url?: string };
const said = (title: string, day: string): Source => ({ kind: 'meeting', label: `${title}, ${day}` });
const doc = (label: string): Source => ({
  kind: 'doc',
  label,
  url: `https://docs.example.com/${label.toLowerCase().replaceAll(' ', '-')}`,
});
export const claim = (
  id: string,
  of: string,
  heading: string,
  text: string,
  days: number,
  from: Source,
  more: Fields = {},
) =>
  row('facts', id, back(days), {
    text,
    page_id: `page-${of}`,
    heading,
    at: Math.round(back(days)),
    sources: JSON.stringify([from]),
    added_by: 'claude:chat-1',
    state: 'live',
    ...more,
  });

const claims = () => [
  claim('c-team', 'platform', 'People', 'Ada leads the team, and Alan owns the payment code.', 30, doc('Team page')),
  claim(
    'c-ask',
    'platform',
    'How to ask',
    'Questions go to #platform and get an answer the same day.',
    12,
    doc('Team page'),
  ),
  claim('c-barbara', 'store', 'People', 'Barbara keeps the list of new shops.', 12, said(ROLLOUT, 'first meeting')),
  claim('c-help', 'store', 'How to ask', 'A shop calls the help line before it writes a ticket.', 20, doc('Help line')),
  claim(
    'c-ten',
    'rollout',
    'Plan',
    'The rollout starts with ten percent of the stores.',
    12,
    said(ROLLOUT, 'first meeting'),
  ),
  claim('c-firstday', 'rollout', 'Plan', 'Every shop gets a call on its first day.', 5, said(ROLLOUT, 'last week')),
  claim(
    'c-paper',
    'rollout',
    'Fallback',
    'Paper receipts stay for a month after a shop has started.',
    5,
    said(ROLLOUT, 'last week'),
  ),
  claim('c-mail', 'rollout', 'Sign up', 'Shops sign up by mail.', 12, said(ROLLOUT, 'first meeting'), {
    contested: JSON.stringify({ by: BARBARA, at: Math.round(back(4)), note: 'There is a form now' }),
  }),
  claim(
    'c-three',
    'import',
    'When it runs',
    'The nightly import runs at 03:00 and ends before the shops open.',
    15,
    said(SYNC, 'two weeks ago'),
  ),
  claim(
    'c-restart',
    'import',
    'When it fails',
    'The import can be started again; it skips what is already in.',
    25,
    doc('Import guide'),
  ),
  claim('c-four', 'import', 'When it runs', 'The nightly import runs at 04:00.', 80, doc('Import guide'), {
    superseded_by: 'c-three',
  }),
  claim('c-hyphen', 'search', 'What is left', 'The new search misses words with a hyphen.', 8, said(SYNC, 'last week')),
  claim(
    'c-old',
    'search',
    'Plan',
    'The old search stays until the new one has had two quiet weeks.',
    8,
    said(SYNC, 'last week'),
  ),
  claim('c-ada', 'ada', 'Work', 'Ada Lovelace writes the guide for people on call.', 15, said(SYNC, 'two weeks ago')),
  claim(
    'c-ada-mornings',
    'ada',
    'How Ada works',
    'Ada Lovelace keeps the mornings free of meetings.',
    45,
    doc('Team page'),
  ),
  claim('c-grace', 'grace', 'Work', 'Grace Hopper owns the status page from January.', 1, said(SYNC, 'this week')),
  claim('c-friday', 'releases', 'Rules', 'Nothing is released on a Friday afternoon.', 5, said(ROLLOUT, 'last week')),
  claim(
    'c-freeze',
    'releases',
    'Rules',
    'Deploys are frozen from the 23rd to the 2nd.',
    15,
    said(SYNC, 'two weeks ago'),
  ),
  claim(
    'c-two',
    'oncall',
    'Rota',
    'Two people are on call each week, never one alone.',
    15,
    said(SYNC, 'two weeks ago'),
  ),
  claim(
    'c-blue',
    'design',
    'Colours',
    'Links are underlined, and only buttons are blue.',
    6,
    said(DESIGN, 'last week'),
  ),
  claim('c-empty', 'design', 'Text', 'An empty page says in one sentence what to do.', 6, said(DESIGN, 'last week')),
  claim('c-short', 'meetings', 'Rules', 'A meeting without a list of points is cancelled.', 130, doc('Handbook')),
  // These wait for review.
  claim('upd:import', 'import', 'When it runs', 'The nightly import starts at 01:30.', 1, said(SYNC, 'this week'), {
    state: 'proposed',
    replaces: 'c-three',
    why: 'Start the nightly import at 01:30, since 03:00 was too late for the shops',
  }),
  claim(
    'p-north',
    'store',
    'People',
    'Nobody trains the shops in the north yet.',
    2,
    {
      kind: 'slack',
      label: '#stores',
      url: 'https://slack.example.com/archives/stores',
    },
    { state: 'proposed', added_by: 'slack:stores' },
  ),
  claim(
    'p-tag',
    'releases',
    'How',
    'A release gets its tag after the shops have run it for a day.',
    3,
    { kind: 'chat', label: 'Fix the login bug' },
    {
      state: 'proposed',
      why: 'tag it tomorrow, once the shops have used it',
    },
  ),
  // From a chat without a name.
  claim('p-back', 'releases', 'How', 'A release that breaks a till is taken back the same day.', 4, doc('Handbook'), {
    state: 'proposed',
    added_by: 'claude:chat-9',
    sources: '[]',
  }),
];

export const memory = (id: string, days: number, text: string, fields: Fields = {}, more: More = {}) =>
  row('facts', id, back(days), { text, at: Math.round(back(days)), sources: '[]', added_by: 'you', ...fields }, more);

// One of each kind the Memory page shows: waiting, pinned, saved from your words, contested, old and retired.
function memories() {
  const chat = {
    added_by: 'claude:chat-1',
    sources: JSON.stringify([{ kind: 'chat', label: 'Fix the login bug' }]),
  };
  const mine = { profile: 'personal' as const };
  return [
    memory('learn:1', 0, 'Runs the full test suite before every push, also for changes to docs.', {
      ...chat,
      state: 'proposed',
      why: 'always run everything before you push',
    }),
    memory('learn:2', 1, 'Prefers European hosting for new services.', { ...chat, state: 'proposed' }, mine),
    memory('m1', 40, 'Keep commits small: one change each, pushed as it lands.', { pinned: Math.round(back(30)) }),
    memory('said:1', 1, 'Any task that takes more than ten seconds runs in the background.', chat),
    memory('m4', 20, 'Deploys go out on weekdays before 15:00.', {
      contested: JSON.stringify({ by: 'you', at: Math.round(back(1)), note: 'Fridays are off now' }),
    }),
    memory('m5', 130, 'The staging database is reset every Monday morning.'),
    memory('m6', 3, 'Meal suggestions say where, when it is open and what it costs.', {}, mine),
    memory('m8', 60, 'Use the old release checklist.', { state: 'retired' }),
  ];
}

// The next time the clock shows `clock` on one of the weekdays (0 is Sunday).
const next = (clock: string, days = [0, 1, 2, 3, 4, 5, 6]) => {
  for (let i = 0; i < 8; i++) if (at(i, clock) > NOW && days.includes(new Date(at(i)).getDay())) return at(i, clock);
  return at(1, clock);
};
const WEEKDAYS = [1, 2, 3, 4, 5];

export type Run = [status: 'ok' | 'error', output: string, seconds: number, cost: number];
type Job = {
  schedule: string;
  prompt: string;
  enabled?: number;
  next_run_at?: number | null;
  repo?: string;
  quiet?: number;
  personal?: boolean;
  runs: Run[];
  every?: number;
};
// The runs are newest first, `every` so many days, the last one some hours ago.
export function job(id: string, name: string, { runs, personal, every = 1, ...fields }: Job): HubRow[] {
  const profile = personal ? 'personal' : 'work';
  const made = row('jobs', id, back(20), { name, enabled: 1, ...fields }, { profile });
  const ran = runs.map(([status, output, seconds, cost], i) => {
    const started = Math.round(NOW - 5 * HOUR - i * every * DAY);
    const ended = started + seconds * 1000;
    const data = { job_id: id, started_at: started, finished_at: ended, status, output, cost };
    return row('runs', `${id}-run-${i}`, ended, data, { profile });
  });
  return [made, ...ran];
}

const jobs = () => [
  ...job('job-brief', 'Morning brief', {
    schedule: 'weekdays 07:30',
    prompt: 'Read my calendar and open tasks. Write what matters today in at most five lines.',
    next_run_at: next('07:30', WEEKDAYS),
    runs: [
      ['ok', 'Two meetings, and the rollout plan is due at 16:30. Four tasks are overdue.', 48, 0.06],
      ['ok', 'Four meetings. The import ran late again, so Grace may ask about prices.', 52, 0.07],
      ['ok', 'A quiet day: one meeting and three tasks.', 39, 0.05],
    ],
  }),
  ...job('job-import', 'Check the nightly import', {
    schedule: 'daily 06:00',
    prompt: 'Look at the log of the nightly import. Say which shops miss prices, and why.',
    next_run_at: next('06:00'),
    runs: [
      ['error', 'The log could not be read: permission denied for import.log', 12, 0.01],
      ['ok', '41 shops opened with old prices. The supplier file came 50 minutes late.', 95, 0.18],
      ['ok', 'NOTHING NEW', 31, 0.03],
    ],
  }),
  ...job('job-numbers', 'Sales of the week', {
    schedule: 'weekly fri 15:00',
    prompt: 'Compare the sales of this week with the last four. Write three sentences.',
    next_run_at: next('15:00', [5]),
    every: 7,
    runs: [
      ['ok', 'Sales were four percent above the average of the last four weeks. Bikes made up most of it.', 130, 0.31],
      ['ok', 'Sales were flat. Two shops were closed for a day.', 118, 0.28],
    ],
  }),
  ...job('job-pulls', 'Pull requests that wait', {
    schedule: '*/30 8-17 * * 1-5',
    prompt: 'List the pull requests that wait for my review for more than a day.',
    repo: '/work/shop-app',
    quiet: 1,
    next_run_at: next('08:00', WEEKDAYS),
    every: 0.03,
    runs: [
      ['ok', 'NOTHING NEW', 9, 0.004],
      ['ok', 'One waits: Speed up the e2e suite, opened by Alan two days ago.', 14, 0.01],
      ['ok', 'NOTHING NEW', 8, 0.004],
    ],
  }),
  ...job('job-branches', 'Tidy old branches', {
    schedule: 'weekly sun 10:00',
    prompt: 'List the branches that were merged over a month ago. Delete nothing.',
    repo: '/work/shop-app',
    enabled: 0,
    every: 7,
    runs: [['ok', 'Nine branches can go. The oldest is from August.', 41, 0.05]],
  }),
  ...job('job-trains', 'Cheap train tickets', {
    schedule: 'daily 19:00',
    prompt: 'Look for tickets to the cabin on the weekend. Tell me when they cost less than usual.',
    personal: true,
    next_run_at: next('19:00'),
    runs: [
      ['ok', 'NOTHING NEW', 22, 0.02],
      ['ok', 'Friday 16:05 has seats for half the usual price.', 27, 0.03],
    ],
  }),
];

const link = (chat: string) => `https://slack.example.com/archives/${chat}/p1`;
const brief = () =>
  row('briefs', 'slack-brief', NOW - HOUR, {
    kind: 'slack',
    from_at: at(0),
    to_at: Math.round(NOW - HOUR),
    text: [
      '**#rollout**',
      `- Twenty percent of the shops start in January ([Ada](${link('rollout')}))`,
      `- Ada asks if it can be a Monday, and waits for your answer ([Ada](${link('rollout')}))`,
      '',
      '**#stores**',
      `- Two shops asked for training in the north ([Edsger](${link('stores')}))`,
      `- The list for January is ready to read ([Barbara](${link('stores')}))`,
      '',
      '**#platform**',
      `- The import starts at 01:30 from tonight ([Grace](${link('platform')}))`,
    ].join('\n'),
  });

export const slack = (id: string, kind: 'dm' | 'mention' | 'channel', name: string, hours: number, summary: string) => {
  const last = Math.round(NOW - hours * HOUR);
  return row('chats', `slack-${id}`, last, {
    name,
    kind,
    url: `https://slack.example.com/archives/${id}`,
    summary,
    last_at: last,
  });
};
const chats = () => [
  slack('ada', 'dm', ADA, 0.4, 'Asks if the rollout can start on a Monday.'),
  slack('barbara', 'dm', BARBARA, 1.5, 'Needs a room for the design review on short notice.'),
  slack('mary', 'dm', 'Mary Shaw', 3, 'Wants the logo in a larger size for the bikes page.'),
  slack('grace', 'dm', GRACE, 30, 'Sends the login for the status page tomorrow.'),
  slack(
    'import-thread',
    'mention',
    'platform, thread on the import',
    2,
    'Grace says the import starts at 01:30 from tonight.',
  ),
  slack(
    'north-thread',
    'mention',
    'stores, thread on training',
    5,
    'Edsger asks who can train the shops in the north.',
  ),
  slack('blue-thread', 'mention', 'design, thread on links', 54, 'Barbara shows the underlined links on three pages.'),
  slack('rollout', 'channel', 'rollout', 0.5, 'Twenty percent of the shops start in January.'),
  slack('stores', 'channel', 'stores', 4, 'Two shops asked for training. The list for January is ready.'),
  slack('platform', 'channel', 'platform', 6, 'A second database for the reports is ordered.'),
  slack('design', 'channel', 'design', 55, 'The empty pages have new texts.'),
  slack('random', 'channel', 'random', 200, 'Somebody left a cake in the kitchen.'),
];

export const baseRows = (): HubRow[] => [
  ...meetings(),
  ...tasks(),
  ...cards(),
  ...pages(),
  ...claims(),
  ...memories(),
  ...jobs(),
  brief(),
  ...chats(),
];

// What was said in the meetings that have a transcript to open.
export const TRANSCRIPTS: Record<string, string> = {
  'work:cal:rollout-2': [
    'Ada: The first ten percent went well. We had two calls for help in a week.',
    'Barbara: Both were about opening hours. The sheet was wrong and the till was right.',
    'Edsger: Then the hours should come from the till.',
    'Ada: Agreed. So the rollout goes to twenty percent of the stores in January, then we wait a full week before the rest.',
    'Barbara: I call every shop on its first day.',
    'Edsger: I write the training page. Who trains the shops in the north?',
    'Ada: Nobody yet. Let us ask in the channel.',
  ].join('\n'),
  'work:cal:platform-3': [
    'Grace: 41 shops opened with old prices on Friday.',
    'Alan: The import ended at 07:20. The supplier file came late.',
    'Ada: Then 03:00 is too late. Can it start at 01:30?',
    'Alan: Yes, the file is there by one on most nights.',
    'Grace: The reports slow the database down at the same hour.',
    'Ada: Let us buy a second database for them.',
  ].join('\n'),
};
