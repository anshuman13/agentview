// The hub rows of about a year of use, for `sandbox.sh --large`: every row is generated, with very long titles, words
// without spaces and empty fields among them.
type Fields = Record<string, string | number | null>;
type Seeded = { table: string; id: string; daysAgo: number; row: Fields };
type Words = { rand: () => number; sentence: (n: number) => string; paragraph: () => string };

const DAY = 86_400_000;
const REPOS = ['demo', 'stores', 'importer', 'reports'].map((r) => `/workspace/${r}`);
const PEOPLE = ['Ada Lovelace', 'Grace Hopper', 'Alan Turing', 'Edsger Dijkstra', 'Barbara Liskov', 'Donald Knuth'];
const BOARD = ['idea', 'planned', 'building', 'check', 'done', 'dropped'];
const HEADINGS = ['Decisions', 'How it works', 'Open questions', 'People'];

const hasTranscript = (i: number) => i % 50 === 1 && i < 980;

// What the makers below share: the time, the words and titles, and nine o'clock today.
function seeder(now: number, { rand, sentence, paragraph }: Words) {
  const upTo = (n: number) => Math.floor(rand() * n);
  // Every 25th title is far too long for its row, every 40th is one word without a space.
  const title = (i: number) => {
    if (i % 40 === 7) return `${sentence(3).replaceAll(' ', '_')}_`.repeat(12);
    return sentence(i % 25 === 3 ? 60 : 3 + upTo(7));
  };
  return { now, sentence, paragraph, upTo, title, nine: Math.floor(now / DAY) * DAY + 8 * 3_600_000 };
}
type Seeder = ReturnType<typeof seeder>;

function task(i: number, s: Seeder): Seeded {
  const status = i % 20 === 0 ? 'suggested' : 'open';
  const at = i % 3 === 0 ? null : s.nine + (s.upTo(60) - 10) * DAY;
  const row = { title: s.title(i), text: i % 7 ? s.paragraph() : '', status, at, priority: i % 4 };
  const group = at === null && i % 2 ? { group_name: `Thread ${i % 5}` } : {};
  return { table: 'items', id: `task-${i}`, daysAgo: s.upTo(300), row: { ...row, ...group, source: 'task' } };
}

// A phone copy keeps finished tasks for a while only, so most of these stay on the hub.
function doneTask(i: number, s: Seeder): Seeded {
  const row = { title: s.title(i), text: '', status: 'done', source: 'task' };
  return { table: 'items', id: `done-${i}`, daysAgo: i < 150 ? 0 : i / 3, row };
}

function card(i: number, s: Seeder): Seeded {
  const row = { title: s.title(i), status: 'card', board: BOARD[i % 6] as string, board_order: i, priority: i % 4 };
  const repo = i % 9 ? (REPOS[i % 4] as string) : null;
  return { table: 'items', id: `card-${i}`, daysAgo: s.upTo(20), row: { ...row, repo, est_tokens: i * 1000 } };
}

function meetingTitle(i: number, s: Seeder) {
  if (hasTranscript(i)) return `Recorded review ${i}`;
  if (i % 5 === 0) return 'Daily standup';
  return i % 97 === 0 ? '' : s.title(i);
}

function meeting(i: number, s: Seeder): Seeded {
  const starts = s.nine + (Math.floor(i / 3) - 326) * DAY + (i % 3) * 5_400_000;
  const row: Fields = {
    title: meetingTitle(i, s),
    starts_at: new Date(starts).toISOString(),
    ends_at: new Date(starts + 1_800_000).toISOString(),
    people: i % 11 ? JSON.stringify(PEOPLE.slice(i % 4, (i % 4) + 1 + (i % 5))) : '',
  };
  const past = starts < s.now;
  if (past && i % 5) Object.assign(row, { notes: i % 2 ? s.paragraph() : '', summary: s.paragraph() });
  if (past && i % 5 === 1) row.decisions = JSON.stringify([s.sentence(9), s.sentence(12)]);
  if (hasTranscript(i)) row.transcript = 'done';
  return { table: 'meetings', id: `cal:large-${i}`, daysAgo: past ? (s.now - starts) / DAY : 0, row };
}

function page(i: number, s: Seeder): Seeded {
  const row = { title: s.title(i), section: `Section ${i % 12}`, summary: i % 6 ? s.sentence(14) : '', sort: i };
  return { table: 'pages', id: `page-${i}`, daysAgo: s.upTo(200), row };
}

function claim(i: number, s: Seeder): Seeded {
  const age = s.upTo(330);
  const row: Fields = {
    text: i % 40 === 7 ? s.title(i) : s.sentence(8 + s.upTo(25)),
    // One page has many claims, as Memory does.
    page_id: i % 12 === 5 ? null : i % 12 === 7 ? 'page-0' : `page-${i % 300}`,
    heading: HEADINGS[i % 4] as string,
    at: s.now - age * DAY,
    sources: JSON.stringify([{ kind: 'doc', label: s.sentence(2) }]),
    state: i % 12 === 1 ? 'proposed' : i % 30 === 2 ? 'retired' : null,
  };
  return { table: 'facts', id: `claim-${i}`, daysAgo: age, row };
}

function job(i: number, s: Seeder): Seeded {
  const row = {
    name: i % 15 === 14 ? '' : s.title(i),
    schedule: ['daily 08:00', 'weekdays 09:30', 'weekly mon 07:00', 'hourly'][i % 4] as string,
    prompt: s.paragraph(),
    enabled: i % 3 ? 1 : 0,
    // Far enough away that the sandbox hub starts none of them.
    next_run_at: s.now + 30 * DAY,
  };
  return { table: 'jobs', id: `job-${i}`, daysAgo: s.upTo(100), row };
}

// Twenty runs a job, one a day.
function run(i: number, s: Seeder): Seeded {
  const [of, day] = [Math.floor(i / 20), (i % 20) + 1];
  const started = s.now - day * DAY;
  const row = { job_id: `job-${of}`, started_at: started, finished_at: started + 60_000 };
  const end = { status: day % 9 === 5 ? 'error' : 'ok', output: s.paragraph(), cost: 0.01 };
  return { table: 'runs', id: `run-${of}-${day}`, daysAgo: day, row: { ...row, ...end } };
}

export function* largeRows(now: number, words: Words): Generator<Seeded> {
  const s = seeder(now, words);
  const makers: [number, (i: number, s: Seeder) => Seeded][] = [
    [600, task],
    [900, doneTask],
    [300, card],
    [1000, meeting],
    [300, page],
    [3000, claim],
    [60, job],
    [1200, run],
  ];
  for (const [n, make] of makers) for (let i = 0; i < n; i++) yield make(i, s);
}

// Transcripts stay in a table of the hub's own, 2,000 lines each.
export function* largeTranscripts({ rand, sentence }: Words) {
  for (let i = 0; i < 1000; i++) {
    if (!hasTranscript(i)) continue;
    const line = () => `${PEOPLE[Math.floor(rand() * PEOPLE.length)]}: ${sentence(12)}.`;
    yield { id: `cal:large-${i}`, text: Array.from({ length: 2000 }, line).join('\n') };
  }
}
