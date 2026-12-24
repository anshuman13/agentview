import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { savePaste } from './body.js';
import { waitFor } from '../../../testing.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'pastes-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('savePaste', () => {
  it('removes pastes older than seven days and keeps recent ones', async () => {
    const old = path.join(dir, 'old.txt');
    await writeFile(old, 'x');
    await writeFile(path.join(dir, 'fresh.txt'), 'x');
    const eightDays = new Date(Date.now() - 8 * 86_400_000);
    await utimes(old, eightDays, eightDays);
    const saved = await savePaste(new Request('http://x', { method: 'POST', body: 'hi' }), 'a.txt', dir);
    await waitFor(async () => expect(await readdir(dir)).not.toContain('old.txt'));
    const left = await readdir(dir);
    expect(left).toContain('fresh.txt');
    expect(left).toContain(path.basename(saved));
  });

  it('keeps every image of a task', async () => {
    const old = path.join(dir, 'old.png');
    await writeFile(old, 'x');
    await utimes(old, new Date(0), new Date(0));
    await savePaste(new Request('http://x', { method: 'POST', body: 'hi' }), 'a.png', dir, true);
    await Bun.sleep(50);
    expect(await readdir(dir)).toContain('old.png');
  });
});
