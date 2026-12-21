import { expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { searchWiki } from './wikiSearch.js';

let tick = 1_000;
const row = (table: string, id: string, fields: Record<string, unknown>, profile: 'work' | 'personal' = 'work') => ({
  table,
  id,
  profile,
  updated_at: ++tick,
  fields,
});
const ids = (rows: Record<string, unknown>[]) => rows.map((r) => r.id);

test('searchWiki ranks claims, matches on any word and scopes by profile', () => {
  const db = openDb(':memory:');
  applyChanges(db, [
    row('pages', 'p1', { title: 'Gateway', section: 'Systems', state: 'live' }),
    row('pages', 'p2', { title: 'Old gateway', section: 'Systems', state: 'rejected' }),
    row('facts', 'f1', { page_id: 'p1', text: 'The API gateway applies a rate limit of 60 requests a minute.', at: 5 }),
    row('facts', 'f2', { page_id: 'p1', text: 'The gateway has a limit per user.', at: 9 }),
    row('facts', 'f3', { page_id: 'p1', text: 'Deploys are on Fridays.', at: 7 }),
    row('facts', 'f4', { page_id: 'p1', text: 'The gateway limit is secret.' }, 'personal'),
  ]);
  const r = searchWiki(db, 'api gateway rate limit', 'work');
  expect(ids(r.claims)).toEqual(['f1', 'f2']);
  expect(r.pages).toEqual([{ id: 'p1', title: 'Gateway', section: 'Systems', state: 'live' }]);
  expect(r.claims[0]).toMatchObject({ page_title: 'Gateway', heading: null });
  expect(searchWiki(db, 'gateway "limit*', 'work').claims.length).toBe(2);
  expect(searchWiki(db, '(a OR b) - : *', 'work')).toEqual({ pages: [], claims: [] });
  expect(searchWiki(db, 'with that', 'work')).toEqual({ pages: [], claims: [] });
});

test('openDb rebuilds a text-only claim index with the sources column and keeps the claims', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wikisearch-'));
  const file = path.join(dir, 'hub.db');
  try {
    const first = openDb(file);
    applyChanges(first, [
      row('facts', 'f1', { text: 'Importer notes.', sources: JSON.stringify([{ kind: 'pr', label: 'Build 77' }]) }),
    ]);
    for (const suffix of ['ai', 'ad', 'au']) first.exec(`DROP TRIGGER facts_fts_${suffix}`);
    first.exec('DROP TABLE facts_fts');
    first.exec(
      "CREATE VIRTUAL TABLE facts_fts USING fts5(text, content='facts', tokenize='unicode61 remove_diacritics 2')",
    );
    first.exec("INSERT INTO facts_fts(facts_fts) VALUES ('rebuild')");
    expect(ids(searchWiki(first, 'build 77', 'work').claims)).toEqual([]);
    first.close();
    const db = openDb(file);
    expect(ids(searchWiki(db, 'build 77', 'work').claims)).toEqual(['f1']);
    expect(ids(searchWiki(db, 'importer', 'work').claims)).toEqual(['f1']);
    applyChanges(db, [
      row('facts', 'f2', { text: 'More.', sources: JSON.stringify([{ kind: 'pr', label: 'Build 78' }]) }),
    ]);
    expect(ids(searchWiki(db, '78', 'work').claims)).toEqual(['f2']);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('the index follows inserts, updates, soft deletes and deletes', () => {
  const db = openDb(':memory:');
  const hits = (q: string) => ids(searchWiki(db, q, 'work').claims);
  applyChanges(db, [
    row('pages', 'p1', { title: 'Billing', state: 'live' }),
    row('facts', 'f1', { page_id: 'p1', text: 'Invoices go out nightly.' }),
  ]);
  expect(hits('invoices')).toEqual(['f1']);
  applyChanges(db, [row('facts', 'f1', { text: 'Receipts go out nightly.' })]);
  expect(hits('invoices')).toEqual([]);
  expect(hits('receipts')).toEqual(['f1']);
  applyChanges(db, [{ ...row('facts', 'f1', {}), deleted: true }]);
  expect(hits('receipts')).toEqual([]);
  applyChanges(db, [row('facts', 'f2', { page_id: 'p1', text: 'Refunds take a week.' })]);
  expect(hits('refunds')).toEqual(['f2']);
  db.exec("DELETE FROM facts WHERE id = 'f2'");
  expect(hits('refunds')).toEqual([]);
});

test('opening a hub db without the FTS tables indexes existing rows', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-')), 'hub.db');
  const db = openDb(file);
  applyChanges(db, [
    row('pages', 'p1', { title: 'Billing', state: 'live' }),
    row('facts', 'f1', { page_id: 'p1', text: 'Invoices go out nightly.' }),
  ]);
  for (const t of ['facts', 'pages']) {
    for (const s of ['ai', 'ad', 'au']) db.exec(`DROP TRIGGER ${t}_fts_${s}`);
    db.exec(`DROP TABLE ${t}_fts`);
  }
  db.close();
  const again = openDb(file);
  expect(ids(searchWiki(again, 'invoices', 'work').claims)).toEqual(['f1']);
  expect(ids(searchWiki(again, 'billing', 'work').pages)).toEqual(['p1']);
});
