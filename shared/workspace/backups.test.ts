import { expect, it } from 'bun:test';
import { keepBackups, toPull } from './backups';

it('pulls backups that are missing or newer on the mini', () => {
  const remote = [
    { name: 'assistant-2026-11-24.db', size: 10, mtime: 200 },
    { name: 'travel-2026-11-24.tgz', size: 5, mtime: 100 },
    { name: 'travel-2026-11-23.tgz', size: 5, mtime: 50 },
    { name: 'transcripts-2026-11-23.tgz', size: 9, mtime: 50 },
    { name: '../etc.db', size: 1, mtime: 1 },
  ];
  const local = [
    { name: 'assistant-2026-11-24.db', size: 10, mtime: 150 },
    { name: 'travel-2026-11-24.tgz', size: 5, mtime: 100 },
  ];
  expect(toPull(remote, local).map((f) => f.name)).toEqual([
    'assistant-2026-11-24.db',
    'travel-2026-11-23.tgz',
    'transcripts-2026-11-23.tgz',
  ]);
});

it('does not pull a copy again whose time only lost its fraction of a millisecond', () => {
  const name = 'state-2026-12-20.tgz';
  const remote = [{ name, size: 10, mtime: 1797723539722.6108 }];
  expect(toPull(remote, [{ name, size: 10, mtime: 1797723539722 }])).toEqual([]);
});

it('keeps 3 days of copies and the newest of each ISO week for 8 weeks', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  const file = (name: string) => ({
    name,
    size: 1,
    mtime: Date.parse(`${name.split(/-(.+)\./)[1]}T03:00:00Z`),
  });
  const names = [
    'assistant-2026-12-06.db',
    'assistant-2026-12-04.db',
    'assistant-2026-12-02.db',
    'assistant-2026-12-01.db',
    'travel-2026-12-01.tgz',
    'assistant-2026-11-29.db',
    'assistant-2026-11-23.db',
    'assistant-2026-10-12.db',
    'assistant-2026-10-04.db',
  ];
  expect(keepBackups(names.map(file), now).map((f) => f.name)).toEqual([
    'assistant-2026-12-06.db',
    'assistant-2026-12-04.db',
    'travel-2026-12-01.tgz',
    'assistant-2026-11-29.db',
    'assistant-2026-10-12.db',
  ]);
});

it('keeps the newest copy of each kind however old, so a stopped backup job never empties the folder', () => {
  const file = (name: string) => ({ name, size: 1, mtime: Date.parse(name.match(/\d{4}-\d\d-\d\d/)?.[0] ?? '') });
  const names = ['assistant-2026-10-05.db', 'assistant-2026-10-06.db', 'state-2026-09-01.tgz'];
  expect(keepBackups(names.map(file), Date.parse('2026-12-06')).map((f) => f.name)).toEqual([
    'assistant-2026-10-06.db',
    'state-2026-09-01.tgz',
  ]);
});
