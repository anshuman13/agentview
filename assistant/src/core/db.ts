import { Database, type Statement } from 'bun:sqlite';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { TABLES } from '../../../shared/tables.js';

export const DB_DIR = path.join(os.homedir(), '.agentview', 'assistant');
const DB_PATH = path.join(DB_DIR, 'assistant.db');

export type Profile = 'work' | 'personal';
export const isProfile = (v: unknown): v is Profile => v === 'work' || v === 'personal';

export { TABLES };

// The non-blank strings of a JSON array column; anything else reads as empty.
export function textList(s: string | null): string[] {
  try {
    const v = JSON.parse(s ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : [];
  } catch {
    return [];
  }
}

const COMMON_COLUMNS = `
  id TEXT NOT NULL,
  profile TEXT NOT NULL CHECK (profile IN ('work','personal')),
  version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  field_times TEXT NOT NULL DEFAULT '{}'
`;

function createTableSQL(tableName: string, dataColumns: string[]): string {
  const columns = [COMMON_COLUMNS];
  for (const col of dataColumns) {
    columns.push(`${col}`);
  }
  columns.push(`PRIMARY KEY (profile, id)`);
  return `CREATE TABLE IF NOT EXISTS ${tableName} (${columns.join(',')})`;
}

function createIndexSQL(tableName: string): string {
  return `CREATE INDEX IF NOT EXISTS ${tableName}_version_idx ON ${tableName}(version)`;
}

function createHubTables(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT
    )
  `);
  // Transcript text stays on the hub: it is large and the apps search it here. folded is the lowercased text.
  db.exec(`
    CREATE TABLE IF NOT EXISTS transcripts (
      profile TEXT NOT NULL,
      id TEXT NOT NULL,
      doc TEXT,
      text TEXT NOT NULL,
      folded TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (profile, id)
    )
  `);

  // Decisions the Slack scan saw in channels, kept on the hub for wiki updates.
  db.exec(`
    CREATE TABLE IF NOT EXISTS slack_decisions (
      profile TEXT NOT NULL,
      id TEXT NOT NULL,
      text TEXT NOT NULL,
      channel TEXT NOT NULL,
      url TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (profile, id)
    )
  `);

  // Pull requests the server's auto-merge merged, kept on the hub for wiki updates.
  db.exec(`
    CREATE TABLE IF NOT EXISTS shipped_prs (
      profile TEXT NOT NULL,
      id TEXT NOT NULL,
      title TEXT NOT NULL,
      repo TEXT NOT NULL,
      url TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (profile, id)
    )
  `);

  // Replies the autopilot sent or would send for Slack asks, hub only: one row per ask.
  db.exec(`
    CREATE TABLE IF NOT EXISTS replies (
      profile TEXT NOT NULL,
      id TEXT NOT NULL,
      who TEXT,
      chat TEXT,
      tier TEXT,
      confidence REAL,
      why TEXT,
      text TEXT,
      mode TEXT,
      status TEXT NOT NULL,
      url TEXT,
      at INTEGER NOT NULL,
      sent_at INTEGER,
      PRIMARY KEY (profile, id)
    )
  `);
}

const columnsOf = (db: Database, table: string) =>
  new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));

function addRepliesColumns(db: Database) {
  const existing = columnsOf(db, 'replies');
  const added = [
    'edited INTEGER',
    'claims TEXT',
    'thread TEXT',
    'tries INTEGER',
    'draft_text TEXT',
    'skip_reason TEXT',
  ];
  for (const column of added) {
    if (!existing.has(column.split(' ')[0])) db.exec(`ALTER TABLE replies ADD COLUMN ${column}`);
  }
}

function syncTables(db: Database) {
  for (const [tableName, dataColumns] of Object.entries(TABLES)) {
    db.exec(createTableSQL(tableName, dataColumns));
    db.exec(createIndexSQL(tableName));
    const existing = columnsOf(db, tableName);
    for (const col of dataColumns) {
      if (!existing.has(col)) db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${col}`);
    }
  }
}

function createLookupIndexes(db: Database) {
  db.exec('CREATE INDEX IF NOT EXISTS items_meeting_idx ON items(profile, meeting_id)');
  db.exec('CREATE INDEX IF NOT EXISTS items_status_idx ON items(profile, status)');
  db.exec('CREATE INDEX IF NOT EXISTS meetings_starts_idx ON meetings(starts_at)');
  db.exec('CREATE INDEX IF NOT EXISTS facts_replaces_idx ON facts(profile, replaces)');
  db.exec('CREATE INDEX IF NOT EXISTS runs_job_idx ON runs(profile, job_id)');
}

function createSearchIndexes(db: Database) {
  for (const [fts, table, cols] of [
    ['facts_fts', 'facts', ['text', 'sources']],
    ['pages_fts', 'pages', ['title', 'summary']],
  ] as const) {
    db.transaction(() => {
      const have = columnsOf(db, fts);
      if (have.size && (have.size !== cols.length || cols.some((c) => !have.has(c)))) {
        for (const suffix of ['ai', 'ad', 'au']) db.exec(`DROP TRIGGER IF EXISTS ${fts}_${suffix}`);
        db.exec(`DROP TABLE ${fts}`);
      }
      const fresh = !db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(fts);
      const list = cols.join(', ');
      const old = cols.map((c) => `old.${c}`).join(', ');
      const next = cols.map((c) => `new.${c}`).join(', ');
      db.exec(
        `CREATE VIRTUAL TABLE IF NOT EXISTS ${fts} USING fts5(${list}, content='${table}', tokenize='unicode61 remove_diacritics 2')`,
      );
      db.exec(
        `CREATE TRIGGER IF NOT EXISTS ${fts}_ai AFTER INSERT ON ${table} BEGIN INSERT INTO ${fts}(rowid, ${list}) VALUES (new.rowid, ${next}); END`,
      );
      db.exec(
        `CREATE TRIGGER IF NOT EXISTS ${fts}_ad AFTER DELETE ON ${table} BEGIN INSERT INTO ${fts}(${fts}, rowid, ${list}) VALUES ('delete', old.rowid, ${old}); END`,
      );
      db.exec(
        `CREATE TRIGGER IF NOT EXISTS ${fts}_au AFTER UPDATE ON ${table} BEGIN INSERT INTO ${fts}(${fts}, rowid, ${list}) VALUES ('delete', old.rowid, ${old}); INSERT INTO ${fts}(rowid, ${list}) VALUES (new.rowid, ${next}); END`,
      );
      if (fresh) db.exec(`INSERT INTO ${fts}(${fts}) VALUES ('rebuild')`);
    })();
  }
}

export function openDb(file: string = DB_PATH): Database {
  if (file !== ':memory:') {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }

  const db = new Database(file);
  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA foreign_keys = OFF');
  db.run('PRAGMA busy_timeout = 5000');

  createHubTables(db);
  addRepliesColumns(db);
  syncTables(db);
  createLookupIndexes(db);
  createSearchIndexes(db);

  const versionRow = db.prepare('SELECT value FROM meta WHERE key = ?').get('version');
  if (!versionRow) {
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('version', '0');
  }
  // Names this hub, so a device that cached another hub's rows drops them.
  db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run('hub', crypto.randomUUID());

  return db;
}

const statements = new WeakMap<Database, Map<string, Statement>>();

export function stmt(db: Database, sql: string): Statement {
  let cache = statements.get(db);
  if (!cache) {
    cache = new Map();
    statements.set(db, cache);
  }
  let st = cache.get(sql);
  if (!st) {
    st = db.prepare(sql);
    cache.set(sql, st);
  }
  return st;
}

export function nextVersion(db: Database): number {
  const result = stmt(
    db,
    'UPDATE meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = ? RETURNING CAST(value AS INTEGER) AS value',
  ).get('version') as { value: number } | undefined;

  if (result) {
    return result.value;
  }

  throw new Error('Failed to update version');
}

export const getMeta = (db: Database, key: string) =>
  (stmt(db, 'SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | null)?.value ?? null;
export const setMeta = (db: Database, key: string, value: string) =>
  stmt(db, 'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);
export const deleteMeta = (db: Database, key: string) => stmt(db, 'DELETE FROM meta WHERE key = ?').run(key);

// Drops the meta keys under prefix whose value, a time in ms, is older than before.
export function pruneMeta(db: Database, prefix: string, before: number) {
  stmt(db, 'DELETE FROM meta WHERE substr(key, 1, length(?)) = ? AND CAST(value AS INTEGER) < ?').run(
    prefix,
    prefix,
    before,
  );
}

export function currentVersion(db: Database): number {
  const row = db.prepare('SELECT CAST(value AS INTEGER) as value FROM meta WHERE key = ?').get('version') as
    | { value: number }
    | undefined;
  return row ? row.value : 0;
}
