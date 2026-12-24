// What `--large` adds to the stub's hub rows (hubRows.ts): long lists on every hub page, each text put together from a
// subject and what happens to it, so that a list reads like work and not like noise.
import {
  type HubRow,
  type Run,
  DAY,
  PEOPLE,
  at,
  back,
  card,
  claim,
  job,
  meeting,
  memory,
  page,
  slack,
  task,
  workday,
} from './hubRows';

const SUBJECTS = [
  'the opening hours',
  'the price labels',
  'the stock count',
  'gift cards',
  'the return form',
  'the staff plan',
  'the delivery times',
  'the loyalty points',
  'the sales report',
  'the payment page',
  'the supplier file',
  'the newsletter',
  'the shop map',
  'the login page',
  'the size guide',
  'the help texts',
  'the packing slip',
];
const WHERE = [
  '',
  ' in the north',
  ' for new shops',
  ' on the phone',
  ' for the outlet',
  ' in Sweden',
  ' at the airport',
];
const list = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));
// 119 different subjects, then again from the start.
const subject = (i: number) =>
  `${SUBJECTS[i % SUBJECTS.length]}${WHERE[Math.floor(i / SUBJECTS.length) % WHERE.length]}`;
const pick = (from: string[], i: number) => from[i % from.length] ?? '';
// Each round of the subjects starts one sentence further, so that no text comes back.
const fill = (from: string[], i: number) =>
  pick(from, i + Math.floor(i / (SUBJECTS.length * WHERE.length))).replace('%', subject(i));
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// 120 characters each.
const LONG = [
  'Find out why the price labels in the northern shops still show last week, although the import says that it ended in time',
  'Agree with the suppliers on one format for delivery times, so that the shops no longer have to call them every Thursday.',
  'Go through every page of the help texts with someone who has never used the till, and write down each place they stopped',
];
// Every 25th title is one of the long ones.
const titled = (i: number, title: string) => (i % 25 === 12 ? pick(LONG, Math.floor(i / 25)) : title);

const TASKS = [
  'Check % before the weekend',
  'Write to the shops about %',
  'Compare % with last year',
  'Ask the suppliers about %',
  'Clean up %',
  'Show Ada the new version of %',
  'Test % with two shops',
  'Write a page about %',
  'Plan the work on %',
  'Fix the spelling in %',
  'Collect questions about %',
];
// Late, today, the days ahead, much later and without a date.
function due(i: number) {
  const slot = i % 10;
  const clock = i % 4 ? '09:00' : `${String(10 + (i % 7)).padStart(2, '0')}:30`;
  if (slot < 2) return at(-1 - (i % 12), clock);
  if (slot === 2) return at(0, clock);
  if (slot < 6) return at(1 + (i % 7), clock);
  if (slot < 8) return at(9 + (i % 40), clock);
  return null;
}
const largeTask = (i: number) =>
  task(
    `lt-${i}`,
    titled(i, fill(TASKS, i)),
    {
      at: due(i),
      days: 1 + (i % 60),
      priority: i % 4,
      text: i % 6 ? null : '- [x] Read the old one\n- [ ] Write the new one',
    },
    { profile: i % 6 === 5 ? 'personal' : 'work' },
  );
const WAITS = ['the numbers for %', 'an answer about %', 'the final text for %'];
const waiting = (i: number) => {
  const who = pick(PEOPLE, i);
  return task(`lw-${i}`, `Waiting on ${who}: ${fill(WAITS, i)}`, { days: 1 + i * 2, people: who });
};

// Ten series, one hour each, 25 weeks back and two ahead.
const SERIES = [
  'Shop call north',
  'Shop call south',
  'Price meeting',
  'Supplier call',
  'Payments weekly',
  'Search team',
  'Stock planning',
  'Newsletter planning',
  'Support handover',
  'Team lunch talk',
];
const DECISIONS = [
  'Change % in the first week of the month',
  'Ask three shops before we touch %',
  'One person answers for %',
  'Leave % alone until spring',
  'Write down the rules for % before anyone changes them',
  'Show % on the front page',
  'Stop sending % by mail',
];
function largeMeeting(i: number) {
  const series = i % SERIES.length;
  const week = Math.floor(i / SERIES.length) - 25;
  const day = week * 7 + (series % 5);
  const starts = workday(day, `${String(8 + series).padStart(2, '0')}:00`);
  const past = starts + DAY < Date.now();
  const heard = past && i % 3 !== 0;
  const decided = heard && i % 5 < 3 ? list(1 + (i % 3), (k) => capital(fill(DECISIONS, i + k * 5))) : undefined;
  return meeting(`large-${i}`, titled(i, SERIES[series] ?? ''), starts, series % 3 ? 45 : 30, {
    people: list(2 + (i % 4), (k) => pick(PEOPLE, series + k)),
    transcript: past ? (heard ? 'done' : i % 2 ? 'missing' : undefined) : undefined,
    summary: heard ? `Most of the time went to ${subject(i)}. ${capital(subject(i + 3))} can wait a week.` : undefined,
    decisions: decided,
    mine: i % 4 === 0,
  });
}

const AREAS = [
  'Returns',
  'Gift cards',
  'Payments',
  'Stock counts',
  'Price labels',
  'Deliveries',
  'Staff plans',
  'Newsletter',
  'Loyalty points',
  'Warehouse',
  'Reports',
  'Help line',
];
const ASPECTS = ['', ' in Norway', ' in Sweden', ' for new shops', ' at night', ' step by step'];
const SECTIONS = ['Teams', 'Projects', 'Practices', 'People'];
const largePage = (i: number) => {
  const title = `${pick(AREAS, i)}${pick(ASPECTS, Math.floor(i / AREAS.length))}`;
  return page(
    `large-${i}`,
    pick(SECTIONS, i % 3),
    titled(i, title),
    10 + i,
    `What we know about ${title.toLowerCase()}.`,
    1 + i,
  );
};
const CLAIMS = [
  'The shops look at % every morning.',
  'Nobody has changed % since the spring.',
  'A mistake in % costs a shop about an hour.',
  'Barbara answers questions about %.',
  'Questions about % can go to the suppliers.',
  'New people learn % in their first week.',
  'The numbers for % are only right after 08:00.',
];
const HEADINGS = ['How it works', 'Who to ask', 'Rules'];
const largeClaim = (i: number) =>
  claim(
    `lc-${i}`,
    `large-${i % 69}`,
    pick(HEADINGS, i),
    capital(fill(CLAIMS, i)),
    1 + ((i * 7) % 120),
    { kind: 'doc', label: 'Handbook', url: 'https://docs.example.com/handbook' },
    i % 12 === 1 ? { state: 'proposed', added_by: 'claude:chat-1' } : {},
  );

const MEMORIES = [
  'Write % in short sentences.',
  'Ask before changing %.',
  'Show a picture when the work is about %.',
  'Give numbers for % per week, never per day.',
  'Use the word shop, never outlet, in texts about %.',
  'Keep the old version of % until the new one is approved.',
  'Send questions about % in one message.',
  'Test % by hand first.',
];
const largeMemory = (i: number) =>
  memory(
    `lm-${i}`,
    2 + ((i * 5) % 140),
    fill(MEMORIES, i),
    i % 15 === 4 ? { state: 'retired' } : i % 10 === 7 ? { state: 'proposed', added_by: 'claude:chat-1' } : {},
    { profile: i % 4 === 3 ? 'personal' : 'work' },
  );

const JOBS = ['Read %', 'Compare % with last week', 'Look for mistakes in %', 'Count the questions about %'];
const TIMES = ['daily 08:00', 'weekdays 09:30', 'weekly mon 07:00', 'hourly', '0 12 1 * *'];
const largeRun = (i: number, k: number): Run =>
  i % 11 === 6 && k === 0
    ? ['error', 'The page did not answer within a minute', 60, 0.01]
    : ['ok', k % 2 ? 'NOTHING NEW' : `Two shops asked about ${subject(i + k)}.`, 20 + i + k * 7, 0.02 + k / 100];
const largeJob = (i: number) =>
  job(`lj-${i}`, titled(i, fill(JOBS, i)), {
    schedule: pick(TIMES, i),
    prompt: `Read what is new about ${subject(i)}. Write at most three sentences, and nothing when nothing changed.`,
    enabled: i % 5 === 4 ? 0 : 1,
    next_run_at: i % 5 === 4 ? null : at(1 + (i % 6), '08:00'),
    runs: list(4, (k) => largeRun(i, k)),
  });

const CARDS = ['Rebuild %', 'Make % faster', 'Show % in dark mode', 'Let the shops change %'];
const COLUMNS = ['ideas', 'ideas', 'planned', 'check', 'done', 'building'];
const PROJECTS = ['Till', 'Shop app', 'Opening hours', 'Stock import', 'Handbook', 'Gift cards', 'Labels'];
const largeCard = (i: number) =>
  card(`lcard-${i}`, titled(i, fill(CARDS, i)), pick(COLUMNS, i), 10 + i, {
    project: i % 8 === 7 ? undefined : pick(PROJECTS, i),
    repo: i % 5 === 4 ? undefined : i % 4,
    priority: i % 4,
    est: i % 3 ? 100_000 * (1 + (i % 9)) : undefined,
    moved: i % 9,
  });

const KINDS = ['channel', 'dm', 'mention'] as const;
const largeChat = (i: number) => {
  const kind = KINDS[i % 3] ?? 'channel';
  const about = subject(i);
  const name = kind === 'dm' ? `${pick(PEOPLE, i)}, ${pick(PEOPLE, i + 1 + (i % 4))}` : `shop-${10 + i}`;
  const summary = `${pick(PEOPLE, i + 2)} has a question about ${about}.`;
  return slack(`large-${i}`, kind, kind === 'mention' ? `${name}, thread on ${about}` : name, 2 + i * 4, summary);
};

const OPEN = 150;
const WAITING = 12;

// 300 meetings, 150 open tasks, 80 pages, 100 memories, 40 routines and 500 cards with those of `base`.
export function largeRows(base: HubRow[]): HubRow[] {
  const count = (test: (r: HubRow) => boolean) => base.filter(test).length;
  const open = count((r) => r.table === 'items' && r.fields.status === 'open');
  const table = (name: string) => count((r) => r.table === name);
  const cards = count((r) => r.table === 'items' && r.fields.status === 'card');
  const memories = count((r) => r.table === 'facts' && r.fields.page_id === null);
  return [
    ...list(OPEN - WAITING - open, largeTask),
    ...list(WAITING, waiting),
    ...list(300 - table('meetings'), largeMeeting),
    ...list(80 - table('pages'), largePage),
    ...list(240, largeClaim),
    ...list(100 - memories, largeMemory),
    ...list(40 - table('jobs'), largeJob).flat(),
    ...list(500 - cards, largeCard),
    ...list(28, largeChat),
  ].map((r) => (r.updated_at > Date.now() ? { ...r, updated_at: Math.round(back(0)) } : r));
}
