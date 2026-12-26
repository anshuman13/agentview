import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hubFiles } from './backups.js';

let home = '';
const put = (name: string) => {
  mkdirSync(path.dirname(path.join(home, name)), { recursive: true });
  writeFileSync(path.join(home, name), 'x');
};
const files = () => hubFiles({ home, state: path.join(home, '.mekk'), assistant: path.join(home, '.mekk/assistant') });
const list = () => [...files().keys()].sort();

beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), 'hub-files-'));
  for (const n of [
    'finance/personal.json',
    'openrouter-private/chats/c.json',
    'finance/payslips/text/2026-01.txt',
    'travel/travel.json',
    'transcripts/a.gz',
    'undone/c/r.json',
  ])
    put(`.mekk/${n}`);
  for (const n of [
    'chrome/Cookies',
    'logs/x',
    'backups/old.tgz',
    'usage.db-wal',
    'server.log',
    'push.json',
    'push.json.bad-1',
  ])
    put(`.mekk/${n}`);
  for (const n of [
    '.claude/projects/p/a.jsonl',
    '.claude-alt/projects/p/b.jsonl',
    '.claude/other',
    '.claude.json',
    '.codex/sessions/c.jsonl',
  ])
    put(n);
});
afterEach(() => rmSync(home, { recursive: true }));

it('refuses to run without a hub database', () => {
  expect(list).toThrow('no hub database');
});

it('lists state, transcripts and a whole copy of each database', async () => {
  mkdirSync(path.join(home, '.mekk/assistant'));
  const open: Database[] = [];
  for (const n of ['assistant/assistant.db', 'usage.db']) {
    const db = new Database(path.join(home, '.mekk', n), { create: true });
    db.run('PRAGMA journal_mode = WAL');
    db.run('create table t(x)');
    db.run("insert into t values ('row')");
    open.push(db);
  }
  expect(list()).toEqual([
    'databases/assistant.sqlite',
    'databases/usage.sqlite',
    'home/.claude-alt/projects/p/b.jsonl',
    'home/.claude/projects/p/a.jsonl',
    'home/.codex/sessions/c.jsonl',
    'state/finance/payslips/text/2026-01.txt',
    'state/finance/personal.json',
    'state/openrouter-private/chats/c.json',
    'state/transcripts/a.gz',
    'state/travel/travel.json',
    'state/undone/c/r.json',
  ]);
  const copy = path.join(home, 'copy.sqlite');
  await Bun.write(copy, files().get('databases/usage.sqlite')?.body ?? '');
  const db = new Database(copy, { readonly: true });
  expect(db.query('select x from t').all()).toEqual([{ x: 'row' }]);
  for (const d of [db, ...open]) d.close();
});
