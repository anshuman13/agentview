import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { savePaste } from './body.js';
import { BadRequest, parseObject } from '../../../shared/node/http.js';
import { waitFor } from '../../../testing.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'pastes-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('parseObject', () => {
  it('parses objects and treats an empty body as {}', () => {
    expect(parseObject('{"a":1}')).toEqual({ a: 1 });
    expect(parseObject('  ')).toEqual({});
  });
  it('rejects non-objects and bad JSON with a 400 error', () => {
    for (const raw of ['null', '5', '[1]', '"x"', '{bad']) expect(() => parseObject(raw), raw).toThrow(BadRequest);
    expect(new BadRequest('x').status).toBe(400);
  });
});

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
});
