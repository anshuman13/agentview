import { afterEach, beforeEach, expect, it } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backupAge, backupDays, backupHub, restoreDay } from './hubBackup.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-22T12:00:00Z');
const MB = 1024 * 1024;
let dir = '';
let hub: Record<string, { data: Buffer; mtime: number }> = {};
let fetched: string[] = [];

const get = async (target: string) => {
  if (target === '/backups')
    return Response.json({
      files: Object.entries(hub).map(([p, f]) => ({ path: p, size: f.data.length, mtime: f.mtime })),
    });
  const name = decodeURIComponent(target.split('path=')[1]);
  fetched.push(name);
  return name === 'state/broken' ? new Response('', { status: 500 }) : new Response(new Uint8Array(hub[name].data));
};

const parts = () => readdirSync(path.join(dir, 'parts'), { recursive: true }).filter((n) => String(n).length > 60);

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'hub-backup-'));
  hub = {
    'home/chat.jsonl': { data: Buffer.alloc(9 * MB, 'a'), mtime: 1.5 },
    'state/pins.json': { data: Buffer.from('[]'), mtime: 2 },
  };
  hub['home/chat.jsonl'].data.fill('b', 4 * MB, 8 * MB).fill('c', 8 * MB);
  fetched = [];
});
afterEach(() => rmSync(dir, { recursive: true }));

it('writes only the part of a file that grew, and fetches no unchanged file', async () => {
  await backupHub(dir, get, NOW - DAY);
  expect(parts()).toHaveLength(4);
  const old = hub['home/chat.jsonl'].data;
  hub['home/chat.jsonl'] = { data: Buffer.concat([old, Buffer.from('new line')]), mtime: 3 };
  fetched = [];
  await backupHub(dir, get, NOW);
  expect(fetched).toEqual(['home/chat.jsonl']);
  expect(parts()).toHaveLength(5);
  const out = path.join(dir, 'out');
  restoreDay(dir, '2026-12-21', path.join(out, 'old'));
  restoreDay(dir, '2026-12-22', path.join(out, 'new'));
  expect(readFileSync(path.join(out, 'old/home/chat.jsonl')).equals(old)).toBe(true);
  expect(readFileSync(path.join(out, 'new/home/chat.jsonl')).equals(hub['home/chat.jsonl'].data)).toBe(true);
  expect(readFileSync(path.join(out, 'new/state/pins.json'), 'utf8')).toBe('[]');
});

it('saves no day when a file fails', async () => {
  hub['state/broken'] = { data: Buffer.from('x'), mtime: 1 };
  await expect(backupHub(dir, get, NOW)).rejects.toThrow('state/broken: 500');
  expect(backupDays(dir)).toEqual([]);
});

it('deletes the parts only an expired day used', async () => {
  await backupHub(dir, get, NOW - 60 * DAY);
  hub = { 'state/pins.json': { data: Buffer.from('[]'), mtime: 2 } };
  await backupHub(dir, get, NOW);
  expect(backupDays(dir)).toEqual(['2026-12-22']);
  expect(parts()).toHaveLength(1);
  expect(backupAge(dir, NOW + 3 * DAY)).toBe(3);
});
