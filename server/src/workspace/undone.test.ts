import { afterAll, afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Undone } from '../../../shared/protocol.js';
import { gitEnv } from '../../../testing.js';
import { STATE_DIR } from '../config.js';
import { gitRoute } from './git.js';
import { bringBack, dropOldCopies, keepingCopy } from './undone.js';

const STORE = path.join(STATE_DIR, 'undone');
const DAY = 24 * 60 * 60_000;
const made: string[] = [];
let repo = '';
const at = (name: string) => path.join(repo, name);
const write = (name: string, text: string | Buffer) => writeFileSync(at(name), text);
const read = (name: string) => readFileSync(at(name), 'utf8');
const sh = (...args: string[]) => execFileSync('git', args, { cwd: repo, env: gitEnv() }).toString();
const status = () => sh('status', '--porcelain', '-uall');
const post = (route: string, body: Record<string, unknown>, cwd = repo) =>
  gitRoute(cwd, route, new URLSearchParams(), body) as Promise<{ undone?: Undone; changed?: string[] }>;

async function undo(route: string, paths: string[], cwd = repo) {
  const { undone } = await post(route, { paths }, cwd);
  if (!undone) throw new Error('no copy was kept');
  return undone;
}

beforeEach(() => {
  repo = mkdtempSync(path.join(os.tmpdir(), 'agentview-undone-'));
  made.push(repo);
  sh('init', '-q', '-b', 'main');
  sh('config', 'user.email', 't@t');
  sh('config', 'user.name', 't');
  mkdirSync(at('sub'));
  for (const f of ['a.txt', 'gone.txt', 'old.txt', 'sub/b.txt']) write(f, `${f}\n`);
  sh('add', '.');
  sh('commit', '-q', '-m', 'init');
});
afterEach(() => {
  setSystemTime();
  rmSync(STORE, { recursive: true, force: true });
});
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const BYTES = Buffer.from([0, 255, 1, 254]);

function changeAll() {
  write('a.txt', 'mine\n');
  rmSync(at('gone.txt'));
  write('sub/b.txt', 'mine too\n');
  mkdirSync(at('new'));
  write('new/run.sh', '#!/bin/sh\n');
  chmodSync(at('new/run.sh'), 0o755);
  write('new/pic.bin', BYTES);
  symlinkSync('a.txt', at('link'));
  return ['a.txt', 'gone.txt', 'sub/b.txt', 'new/run.sh', 'new/pic.bin', 'link'];
}

describe('undoing all changes', () => {
  it('brings back the same files after a restart, new ones too', async () => {
    const paths = changeAll();
    const before = status();
    const copy = await undo('discard', paths);
    expect(status()).toBe('');
    expect([...copy.files].sort()).toEqual([...paths].sort());

    // Another process, as the server is after a restart.
    const run = `import { bringBack } from ${JSON.stringify(path.join(import.meta.dir, 'undone.ts'))};
      await bringBack(${JSON.stringify(repo)}, ${JSON.stringify(copy.id)}, false);`;
    execFileSync(process.execPath, ['-e', run], { env: { ...gitEnv(), AGENTVIEW_LIMITS_DIR: STATE_DIR } });
    expect(status()).toBe(before);
    expect([read('a.txt'), read('sub/b.txt')]).toEqual(['mine\n', 'mine too\n']);
    expect(existsSync(at('gone.txt'))).toBe(false);
    expect(readFileSync(at('new/pic.bin'))).toEqual(BYTES);
    expect(statSync(at('new/run.sh')).mode & 0o111).toBe(0o111);
    expect(lstatSync(at('link')).isSymbolicLink()).toBe(true);
  });

  it('changes no file when the copy can not be made', async () => {
    const paths = changeAll();
    const before = status();
    writeFileSync(STORE, 'in the way');
    await expect(post('discard', { paths })).rejects.toThrow('Nothing was undone. Mekk could not keep a copy');
    await expect(post('revert', { paths })).rejects.toThrow('Nothing was undone');
    expect(status()).toBe(before);
    expect(read('a.txt')).toBe('mine\n');
  });

  it('takes half an undo back when git refuses the rest', async () => {
    write('a.txt', 'mine\n');
    write('new.txt', 'new\n');
    writeFileSync(at('.git/index.lock'), '');
    await expect(post('discard', { paths: ['new.txt', 'a.txt'] })).rejects.toThrow('index.lock');
    expect([read('new.txt'), read('a.txt')]).toEqual(['new\n', 'mine\n']);
    expect(readdirSync(STORE)).toEqual([]);
  });
});

describe('going back to the last commit', () => {
  it('brings back what was staged, a rename too', async () => {
    write('a.txt', 'staged\n');
    sh('add', 'a.txt');
    write('a.txt', 'on disk\n');
    sh('mv', 'old.txt', 'sub/moved.txt');
    const before = status();
    const copy = await undo('revert', ['a.txt', 'sub/moved.txt']);
    expect(status()).toBe('');
    await post('bring-back', { id: copy.id });
    expect(status()).toBe(before);
    expect(sh('show', ':a.txt')).toBe('staged\n');
    expect(read('a.txt')).toBe('on disk\n');
  });

  it('works for a chat in a subfolder', async () => {
    write('sub/b.txt', 'mine\n');
    sh('add', '.');
    const copy = await undo('revert', ['b.txt'], at('sub'));
    await post('bring-back', { id: copy.id }, at('sub'));
    expect(status()).toBe('M  sub/b.txt\n');
  });
});

describe('bringing back', () => {
  it('names a file that changed since, and keeps its text when it is replaced', async () => {
    write('a.txt', 'mine\n');
    write('sub/b.txt', 'mine too\n');
    const { id } = await undo('discard', ['a.txt', 'sub/b.txt']);
    write('a.txt', 'later\n');
    expect(await post('bring-back', { id })).toEqual({ ok: true, changed: ['a.txt'] } as object);
    expect([read('a.txt'), read('sub/b.txt')]).toEqual(['later\n', 'sub/b.txt\n']);
    const { undone } = await post('bring-back', { id, force: true });
    expect([read('a.txt'), read('sub/b.txt')]).toEqual(['mine\n', 'mine too\n']);
    await post('bring-back', { id: undone?.id });
    expect(read('a.txt')).toBe('later\n');
  });

  it('is refused from another folder', async () => {
    write('a.txt', 'mine\n');
    const { id } = await undo('discard', ['a.txt']);
    await expect(bringBack(at('sub'), id, true)).rejects.toThrow('That copy is gone');
    await expect(bringBack(repo, '../undone', true)).rejects.toThrow('That copy is gone');
  });

  it('writes nothing through a folder that became a link', async () => {
    const elsewhere = mkdtempSync(path.join(os.tmpdir(), 'agentview-elsewhere-'));
    made.push(elsewhere);
    mkdirSync(at('new'));
    write('new/x.txt', 'mine\n');
    const { id } = await undo('discard', ['new/x.txt']);
    rmSync(at('new'), { recursive: true, force: true });
    symlinkSync(elsewhere, at('new'));
    await expect(bringBack(repo, id, true)).rejects.toThrow('outside the project');
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it('works in a folder without git', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'agentview-plain-'));
    made.push(dir);
    writeFileSync(path.join(dir, 'x'), 'mine');
    const { undone } = await keepingCopy(dir, ['x'], async () => writeFileSync(path.join(dir, 'x'), 'before'));
    await bringBack(dir, undone?.id ?? '', false);
    expect(readFileSync(path.join(dir, 'x'), 'utf8')).toBe('mine');
  });
});

it('a copy is there for 7 days and gone after', async () => {
  write('a.txt', 'mine\n');
  const { id } = await undo('discard', ['a.txt']);
  setSystemTime(Date.now() + 7 * DAY - 60_000);
  await dropOldCopies();
  expect(readdirSync(STORE)).toEqual([id]);
  setSystemTime(Date.now() + 120_000);
  await expect(bringBack(repo, id, false)).rejects.toThrow('That copy is gone');
  expect(readdirSync(STORE)).toEqual([]);
  expect(read('a.txt')).toBe('a.txt\n');
});
