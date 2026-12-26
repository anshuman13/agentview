import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'bun:test';
import { sh, withoutPaseo } from '../workspace/testRepo.js';

withoutPaseo();
const { pullFolder } = await import('./pullFolder.js');
const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'pull-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));

it('puts a pull request in a folder of its own and leaves the branch and files of a working chat alone', async () => {
  const [origin, chat] = [path.join(root, 'origin'), path.join(root, 'work', 'shop')];
  mkdirSync(origin);
  sh(origin, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(origin, 'a.txt'), 'old\n');
  sh(origin, 'add', '.');
  sh(origin, 'commit', '-qm', 'one');
  sh(origin, 'checkout', '-q', '-b', 'feat');
  writeFileSync(path.join(origin, 'a.txt'), 'new\n');
  sh(origin, 'commit', '-qam', 'two');
  sh(origin, 'update-ref', 'refs/pull/7/head', 'feat');
  sh(origin, 'checkout', '-q', 'main');
  sh(root, 'clone', '-q', origin, chat);
  // The chat has the pull request's own branch open, with a file it is not done with.
  sh(chat, 'checkout', '-q', 'feat');
  writeFileSync(path.join(chat, 'a.txt'), 'half done\n');

  const dir = await pullFolder(chat, 7);

  expect(dir).not.toBe(chat);
  expect(readFileSync(path.join(dir, 'a.txt'), 'utf8')).toBe('new\n');
  expect(sh(chat, 'branch', '--show-current')).toBe('feat\n');
  expect(readFileSync(path.join(chat, 'a.txt'), 'utf8')).toBe('half done\n');
});
