import { expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Checkpoints, copyCheckpoints, forgetCheckpoints } from './checkpoints.js';

const update = (file: string) => [{ path: file, kind: { type: 'update' as const, move_path: null }, diff: '' }];
const temp = () => path.join(mkdtempSync(path.join(os.tmpdir(), 'checkpoints-')), 'a.txt');

it('tells a turn that changed no files from one it does not know', async () => {
  const c = new Checkpoints();
  c.begin('known', 't1');
  expect(await c.rewind('known', ['t1'], true)).toMatchObject({ canRewind: true, filesChanged: [] });
  expect(await c.rewind('known', ['t1', 't2'], true)).toMatchObject({ canRewind: false });
});

it('puts files back to before the first turn, also after a restart and in a copy of the thread', async () => {
  const file = temp();
  writeFileSync(file, 'one');
  const c = new Checkpoints();
  for (const [turn, text] of [
    ['t1', 'two'],
    ['t2', 'three'],
  ]) {
    c.begin('first', turn);
    c.keep('/', update(file));
    writeFileSync(file, text);
  }
  await copyCheckpoints('first', 'copy');
  await forgetCheckpoints('first');
  const later = new Checkpoints();
  expect(await later.rewind('first', ['t1'], true)).toMatchObject({ canRewind: false });
  expect(await later.rewind('copy', ['t2'])).toMatchObject({ filesChanged: [file] });
  expect(readFileSync(file, 'utf8')).toBe('two');
  await later.rewind('copy', ['t1', 't2']);
  expect(readFileSync(file, 'utf8')).toBe('one');
});

it('removes a file that a turn made', async () => {
  const file = temp();
  const c = new Checkpoints();
  c.begin('made', 't1');
  c.keep('/', [{ path: file, kind: { type: 'add' }, diff: '' }]);
  writeFileSync(file, 'new');
  await c.rewind('made', ['t1']);
  expect(existsSync(file)).toBe(false);
});
