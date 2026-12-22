// Writes generated saved chats (and optionally hub rows) into an audit sandbox made by sandbox.sh. Every word comes from
// a seeded generator, never from live data, so before and after runs see the same chats.
//   HOME=<dir> bun scripts/audit/seed-chats.ts <dir> [--chats 150] [--hub-rows 500] [--large]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { largeRows, largeTranscripts } from './seed-large.ts';

const [dir, ...rest] = process.argv.slice(2);
const opt = (name: string, fallback: number) => {
  const i = rest.indexOf(name);
  return i < 0 ? fallback : Number(rest[i + 1]);
};
if (!dir) throw new Error('usage: seed-chats.ts <sandbox dir> [--chats N] [--hub-rows N]');
const home = path.resolve(dir);
// The hub module derives its folder from os.homedir() when imported, so HOME must already be the sandbox.
if (os.homedir() !== home) throw new Error(`HOME must be ${home}: source <dir>/sandbox.env first`);
if (!fs.existsSync(path.join(home, 'sandbox.env'))) throw new Error(`${home} is not a sandbox made by sandbox.sh`);

// mulberry32: small, seeded and without the float overflow of a plain multiply.
let state = 42;
const rand = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)] as T;
const WORDS = (
  'the a server chat build test fix route queue event pane list card sync hub phone file diff commit ' +
  'branch error timer socket token parser layout spec review merge restart log state store index search'
).split(' ');
const sentence = (n: number) => Array.from({ length: n }, () => pick(WORDS)).join(' ');
const paragraph = () =>
  Array.from({ length: 2 + Math.floor(rand() * 5) }, () => `${sentence(8 + Math.floor(rand() * 14))}.`).join(' ');
const uuid = () => {
  const h = () => Math.floor(rand() * 16).toString(16);
  return [8, 4, 4, 4, 12].map((n) => Array.from({ length: n }, h).join('')).join('-');
};

function seedChats(count: number) {
  const cwd = path.join(home, 'workspace', 'demo');
  const project = path.join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(project, { recursive: true });
  // Recent dates: Claude Code deletes transcripts older than cleanupPeriodDays (30 by default) when it starts.
  const start = Math.floor(Date.now() / 86_400_000 - 10) * 86_400_000;
  for (let c = 0; c < count; c++) {
    const sessionId = uuid();
    let t = start + c * 3_600_000;
    let parent: string | null = null;
    const lines: string[] = [];
    const turns = 4 + Math.floor(rand() * 40);
    for (let i = 0; i < turns; i++) {
      const user = i % 2 === 0;
      const id = uuid();
      t += 5_000 + Math.floor(rand() * 120_000);
      const base = { parentUuid: parent, isSidechain: false, cwd, sessionId, gitBranch: 'main', uuid: id };
      const message = user
        ? { role: 'user', content: paragraph() }
        : {
            role: 'assistant',
            model: 'claude-sonnet',
            id: `msg_${id}`,
            content: [{ type: 'text', text: paragraph() }],
          };
      lines.push(
        JSON.stringify({ ...base, type: user ? 'user' : 'assistant', timestamp: new Date(t).toISOString(), message }),
      );
      parent = id;
    }
    fs.writeFileSync(path.join(project, `${sessionId}.jsonl`), `${lines.join('\n')}\n`);
    fs.utimesSync(path.join(project, `${sessionId}.jsonl`), new Date(t), new Date(t));
  }
  console.log(`wrote ${count} chats to ${project}`);
}

const DAY = 86_400_000;
// One of each row a page needs to show its links and Copy buttons: a meeting that starts soon, one that runs and one
// that ended with decisions, a page with a claim that ended meeting may have changed and a retired one, and Slack chats
// with a brief. For the phone's Home: asks from four people (one with a draft), a late task and one for today.
function hubRows(now: number): [string, string, number, Record<string, string | number>][] {
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  const people = JSON.stringify(['Ada Lovelace', 'Grace Hopper']);
  const meeting = (title: string, from: number, slug: string) => ({
    title,
    starts_at: at(from),
    ends_at: at(from + 30),
    people,
    calendar_url: `https://meet.example.com/${slug}`,
  });
  const slack = (name: string, kind: string, days: number) => ({
    name,
    kind,
    url: `https://slack.example.com/archives/${name}`,
    summary: `The ${name} chat agreed on the next step.`,
    last_at: now - days * DAY,
  });
  const task = (title: string, row: Record<string, string | number>) => ({ title, status: 'open', ...row });
  const ask = (title: string, person: string, chat: string, row: Record<string, string | number> = {}) =>
    task(title, {
      source: 'slack',
      people: `${person} · ${chat}`,
      source_url: `https://slack.example.com/archives/${chat.replace('#', '')}`,
      group_name: chat === 'DM' ? 'Direct messages' : chat,
      ...row,
    });
  return [
    [
      'items',
      'ask-1',
      0,
      ask('Can the rollout start on Monday?', 'Ada Lovelace', 'DM', {
        text: 'Can the rollout start on Monday? The stores ask for a date.',
        draft: 'Yes, Monday works. I will tell the stores today.',
      }),
    ],
    ['items', 'ask-2', 0.1, ask('Look at the store list', 'Grace Hopper', '#stores')],
    [
      'items',
      'ask-3',
      0.2,
      ask('Who owns the sign-up page after the move to the new stores?', 'Ada Lovelace', '#rollout'),
    ],
    ['items', 'ask-4', 0.5, ask('Send the numbers from last week', 'Alan Turing', 'DM')],
    ['items', 'ask-5', 1, ask('Book a room for the review', 'Barbara Liskov', '#rollout')],
    ['items', 'ask-6', 2, ask('Share the slides', 'Alan Turing', 'DM')],
    ['items', 'late', 3, task('Order badges for the stores', { at: now - 2 * DAY })],
    ['items', 'today', 0, task('Call the printer', { at: now + 60 * 60_000 })],
    [
      'items',
      'action-1',
      1,
      task('Write down who gets the next twenty stores', { source: 'action', meeting_id: 'cal:past' }),
    ],
    ['meetings', 'cal:soon', 0, meeting('Rollout sync', 9, 'soon')],
    ['meetings', 'cal:live', 0, meeting('Store review', -5, 'live')],
    [
      'meetings',
      'cal:past',
      1,
      {
        ...meeting('Rollout sync', -1500, 'past'),
        summary: 'The rollout grows.',
        decisions: JSON.stringify(['The rollout starts with twenty percent of the stores']),
        transcript: 'done',
        links: JSON.stringify([{ title: 'Transcript', url: 'https://docs.example.com/transcript' }]),
      },
    ],
    ['pages', 'rollout', 9, { title: 'Rollout', section: 'Projects', summary: 'How stores get it.', sort: 1 }],
    [
      'facts',
      'claim-old',
      9,
      { text: 'The rollout starts with ten percent of the stores', page_id: 'rollout', at: now - 9 * DAY },
    ],
    [
      'facts',
      'claim-retired',
      9,
      { text: 'Stores sign up by mail', page_id: 'rollout', at: now - 9 * DAY, state: 'retired' },
    ],
    ['chats', 'slack-1', 0, slack('rollout', 'channel', 0)],
    ['chats', 'slack-2', 5, slack('stores', 'channel', 5)],
    [
      'briefs',
      'slack-brief',
      0,
      { kind: 'slack', text: 'The rollout chat agreed on twenty percent.', from_at: now - DAY, to_at: now },
    ],
  ];
}

async function seedHub(count: number, large: boolean) {
  const { openDb, nextVersion } = await import('../../assistant/src/core/db.ts');
  const file = path.join(home, '.agentview', 'assistant', 'assistant.db');
  const db = openDb(file);
  const insert = db.prepare(
    'INSERT INTO items (id, profile, version, updated_at, title, text, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  db.transaction(() => {
    for (let i = 0; i < count; i++)
      insert.run(uuid(), i % 3 ? 'personal' : 'work', nextVersion(db), Date.now(), sentence(6), paragraph(), 'open');
    const add = (table: string, id: string, updated: number, row: Record<string, string | number | null>) => {
      const fields = { id, profile: 'work', version: nextVersion(db), updated_at: updated, ...row };
      const names = Object.keys(fields);
      db.prepare(`INSERT INTO ${table} (${names}) VALUES (${names.map(() => '?')})`).run(...Object.values(fields));
    };
    for (const [table, id, daysAgo, row] of hubRows(Date.now())) add(table, id, Date.now() - daysAgo * DAY, row);
    // Two calendars that stopped syncing, for the line on the phone's Home.
    const scan = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
    for (const name of ['calendar:work', 'calendar:personal']) {
      const health = { scan: name, ok: Date.now() - DAY, error: 'The calendar login expired', failed: Date.now() };
      scan.run(`scan:${name}`, JSON.stringify(health));
    }
    if (!large) return;
    const words = { rand, sentence, paragraph };
    for (const { table, id, daysAgo, row } of largeRows(Date.now(), words))
      add(table, id, Math.floor(Date.now() - daysAgo * DAY), row);
    const keep = db.prepare('INSERT INTO transcripts (profile, id, text, folded, updated_at) VALUES (?, ?, ?, ?, ?)');
    for (const { id, text } of largeTranscripts(words)) keep.run('work', id, text, text.toLowerCase(), Date.now());
  })();
  db.close();
  console.log(`wrote ${count} hub rows${large ? ' and a year of generated ones' : ''} to ${file}`);
}

seedChats(opt('--chats', 150));
const rows = opt('--hub-rows', 0);
if (rows > 0) await seedHub(rows, rest.includes('--large'));
