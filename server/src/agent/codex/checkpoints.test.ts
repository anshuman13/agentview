import { expect, it } from 'bun:test';
import { Checkpoints } from './checkpoints.js';

it('tells a prompt that changed no files from one it does not know', async () => {
  const c = new Checkpoints();
  c.begin('p1');
  expect(await c.rewind('p1', true)).toMatchObject({ canRewind: true, filesChanged: [] });
  expect(await c.rewind('before-a-restart', true)).toMatchObject({ canRewind: false });
});
