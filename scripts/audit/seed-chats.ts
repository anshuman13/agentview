// Writes generated saved chats (and optionally hub rows) into an audit sandbox made by sandbox.sh. Every word comes from
// a seeded generator, never from live data, so before and after runs see the same chats.
//   HOME=<dir> bun scripts/audit/seed-chats.ts <dir> [--chats 150] [--hub-rows 500]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

async function seedHub(count: number) {
  const { openDb, nextVersion } = await import('../../assistant/src/core/db.ts');
  const file = path.join(home, '.agentview', 'assistant', 'assistant.db');
  const db = openDb(file);
  const insert = db.prepare(
    'INSERT INTO items (id, profile, version, updated_at, title, text, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  db.transaction(() => {
    for (let i = 0; i < count; i++)
      insert.run(uuid(), i % 3 ? 'personal' : 'work', nextVersion(db), Date.now(), sentence(6), paragraph(), 'open');
  })();
  db.close();
  console.log(`wrote ${count} hub rows to ${file}`);
}

seedChats(opt('--chats', 150));
const rows = opt('--hub-rows', 0);
if (rows > 0) await seedHub(rows);
