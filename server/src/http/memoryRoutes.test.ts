import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { afterAll, expect, it } from 'bun:test';
import type { LiveChat, MemoryFile, MemoryFolder } from '../../../shared/protocol.js';
import { memoryDirs } from '../agent/claude/memory.js';
import { memoryRoutes } from './memoryRoutes.js';

// Each call looks the folder up on disk from the top. The temp folder can hold tens of thousands of entries, which made
// that time out on a busy Mac, so this one is in /tmp.
const root = realpathSync(mkdtempSync('/tmp/agentview-memory-routes-'));
const used = path.join(root, 'used');
const unused = path.join(root, 'unused');
const mem = memoryDirs(used)[0];
const git = path.join(mem, 'git.md');
const rules = path.join(used, 'CLAUDE.md');
for (const d of [used, unused, mem]) mkdirSync(d, { recursive: true });
writeFileSync(rules, '# Repo\n');
writeFileSync(path.join(used, 'AGENTS.md'), '# Agents\n');
writeFileSync(path.join(unused, 'CLAUDE.md'), '# Unused\n');
writeFileSync(git, '---\nname: git-workflow\ndescription: push after rebase\n---\n\nRebase first.\n');
writeFileSync(path.join(mem, 'MEMORY.md'), '- [Git](git.md)\n');
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(path.dirname(mem), { recursive: true, force: true });
});

const chats = new Map([['c1', { id: 'c1', cwd: used } as LiveChat]]);
const routes = memoryRoutes({ chats: () => chats, lastViewed: () => '' });
const call = (name: string, folder?: string, body: unknown = null) => {
  const url = new URL(`http://x${name.split(' ')[1]}`);
  if (folder !== undefined) url.searchParams.set('folder', folder);
  return routes[name].run({ req: new Request(url), ip: '', url, method: name.split(' ')[0], body }) as Promise<unknown>;
};
const read = (folder: string) => call('ANY /api/memory', folder) as Promise<MemoryFile[]>;

it('lists a used folder with its own files, without the global instructions', async () => {
  const list = (await call('GET /api/memory/folders')) as MemoryFolder[];
  expect(list.find((f) => f.path === used)?.files.map((f) => f.name)).toEqual([
    'CLAUDE.md',
    'MEMORY.md',
    'git-workflow',
    'AGENTS.md',
  ]);
  expect(list.some((f) => f.path === unused)).toBe(false);
});

it('refuses a folder no chat has used, on every route', async () => {
  const no = { status: 400, body: { error: 'No chat has used this folder' } };
  const file = path.join(unused, 'CLAUDE.md');
  for (const folder of [unused, '', root, `${used}/../unused`, `${used}/`]) {
    expect(await call('ANY /api/memory', folder)).toEqual(no);
    expect(await call('POST /api/memory/save', folder, { path: file, text: 'x' })).toEqual(no);
    expect(await call('POST /api/memory/remove', folder, { path: file })).toEqual(no);
    expect(await call('POST /api/memory/restore', folder, { path: file, raw: 'x', lines: [] })).toEqual(no);
  }
  expect(readFileSync(file, 'utf8')).toBe('# Unused\n');
});

it('edits the rule file by folder, and never forgets it', async () => {
  const file = (await read(used)).find((f) => f.path === rules);
  expect(file).toMatchObject({ rules: true, editable: true });
  expect(await call('POST /api/memory/save', used, { path: rules, text: '# Changed' })).toEqual({ previous: '# Repo' });
  expect(readFileSync(rules, 'utf8')).toBe('# Changed\n');
  expect(await call('POST /api/memory/remove', used, { path: rules })).toMatchObject({ status: 400 });
  expect(existsSync(rules)).toBe(true);
});

it('does not edit a rule file that links out of the folder', async () => {
  const linked = path.join(root, 'linked');
  mkdirSync(linked);
  symlinkSync(path.join(unused, 'CLAUDE.md'), path.join(linked, 'CLAUDE.md'));
  chats.set('c2', { id: 'c2', cwd: linked } as LiveChat);
  const file = path.join(linked, 'CLAUDE.md');
  expect((await read(linked))[0]).toMatchObject({ rules: true, editable: false });
  expect(await call('POST /api/memory/save', linked, { path: file, text: 'x' })).toMatchObject({ status: 400 });
  expect(readFileSync(path.join(unused, 'CLAUDE.md'), 'utf8')).toBe('# Unused\n');
});

it('forgets a memory file by folder and puts it back', async () => {
  const raw = readFileSync(git, 'utf8');
  const removed = (await call('POST /api/memory/remove', used, { path: git })) as { raw: string; lines: string[] };
  expect(existsSync(git)).toBe(false);
  expect(await call('POST /api/memory/restore', used, { path: git, ...removed })).toEqual({ ok: true });
  expect(readFileSync(git, 'utf8')).toBe(raw);
});
