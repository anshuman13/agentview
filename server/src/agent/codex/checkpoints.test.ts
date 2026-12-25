import { expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Checkpoints } from './checkpoints.js';

it('tells a prompt that changed no files from one it does not know', async () => {
  const c = new Checkpoints();
  c.begin('p1');
  expect(await c.rewind('p1', true)).toMatchObject({ canRewind: true, filesChanged: [] });
  expect(await c.rewind('before-a-restart', true)).toMatchObject({ canRewind: false });
});

it('keeps what a prompt changed until the next one, so going back can be undone', async () => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'checkpoints-')), 'a.txt');
  writeFileSync(file, 'one');
  const c = new Checkpoints();
  c.begin('p1');
  c.begin('p2');
  c.keep('/', [{ path: file, kind: { type: 'update', move_path: null }, diff: '' }]);
  writeFileSync(file, 'two');
  await c.rewind('p2');
  expect(readFileSync(file, 'utf8')).toBe('one');
  expect(await c.rewind('p1', true)).toMatchObject({ filesChanged: [] });
  c.undo();
  expect(await c.rewind('p2', true)).toMatchObject({ filesChanged: [file] });
  await c.rewind('p2');
  c.begin('p3');
  expect(await c.rewind('p2', true)).toMatchObject({ canRewind: false });
});
