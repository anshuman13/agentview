import { afterAll, expect, test } from 'bun:test';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { moveHome } from './mekkHome.js';

const homes: string[] = [];
const newHome = () => {
  homes.push(mkdtempSync(path.join(tmpdir(), 'mekk-home-')));
  return homes[homes.length - 1];
};
afterAll(() => {
  for (const h of homes) rmSync(h, { recursive: true, force: true });
});

const put = (file: string, text = 'x') => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const read = (...p: string[]) => readFileSync(path.join(...p), 'utf8');

test('moves the folder and leaves a link, and a second start changes nothing', () => {
  const home = newHome();
  put(`${home}/.agentview/runs.json`, 'runs');
  put(`${home}/.agentview-last.json`, 'last');
  put(`${home}/.agentview-android/key`, 'key');
  for (let start = 0; start < 2; start++) {
    moveHome(home);
    expect(lstatSync(`${home}/.mekk`).isDirectory()).toBe(true);
    expect(readlinkSync(`${home}/.agentview`)).toBe('.mekk');
    expect(read(home, '.agentview/runs.json')).toBe('runs');
    expect(readdirSync(home).sort()).toEqual([
      '.agentview',
      '.agentview-android',
      '.agentview-last.json',
      '.mekk',
      '.mekk-last.json',
    ]);
  }
  // An agent host from before the move still writes the old name.
  writeFileSync(`${home}/.agentview-last.json`, 'later');
  expect(read(home, '.mekk-last.json')).toBe('later');
});

test('leaves two folders with files alone', () => {
  const home = newHome();
  put(`${home}/.agentview/a`, 'old');
  put(`${home}/.mekk/a`, 'new');
  moveHome(home);
  expect([read(home, '.agentview/a'), read(home, '.mekk/a')]).toEqual(['old', 'new']);
});

test('replaces an empty new folder', () => {
  const home = newHome();
  put(`${home}/.agentview/a`, 'old');
  mkdirSync(`${home}/.mekk`);
  moveHome(home);
  expect(read(home, '.mekk/a')).toBe('old');
});

test('a Mac without the old folder gets no link', () => {
  const home = newHome();
  moveHome(home);
  expect(readdirSync(home)).toEqual([]);
});

test('the Ask Claude chats are found under the new folder name', () => {
  const home = newHome();
  const slug = (dir: string) => `${home}${dir}`.replace(/[^a-zA-Z0-9]/g, '-');
  put(`${home}/.agentview/codex-work/x`);
  put(`${home}/.claude/projects/${slug('/.agentview/codex-work')}/chat.jsonl`, 'chat');
  moveHome(home);
  expect(read(home, '.claude/projects', slug('/.mekk/codex-work'), 'chat.jsonl')).toBe('chat');
  expect(existsSync(`${home}/.claude/projects/${slug('/.mekk/codex-personal')}`)).toBe(false);
});

test('processes that start at once all go on with the moved folder', async () => {
  for (let round = 0; round < 5; round++) {
    const home = newHome();
    put(`${home}/.agentview/a`, 'old');
    const starts = Array.from({ length: 6 }, () =>
      Bun.spawn([process.execPath, path.join(import.meta.dir, 'mekkHome.ts')], {
        env: { ...process.env, HOME: home },
        stderr: 'pipe',
        timeout: 20_000,
      }),
    );
    expect(await Promise.all(starts.map((p) => p.exited))).toEqual(starts.map(() => 0));
    const said = (await Promise.all(starts.map((p) => new Response(p.stderr).text()))).join('');
    expect(said.match(/moved/g)).toHaveLength(1);
    expect(said).not.toMatch(/both have files|no link/);
    expect(readlinkSync(`${home}/.agentview`)).toBe('.mekk');
    expect(readdirSync(`${home}/.mekk`)).toEqual(['a']);
  }
});
