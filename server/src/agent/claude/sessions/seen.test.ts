import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../../testing.js';

let home: string;
let seen: typeof import('./seen.js');

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'seen-'));
  stubEnv('HOME', home);
  seen = await import('./seen.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('seen route', () => {
  it('stores 0 for an id marked unread', async () => {
    await seen.seenRoute('POST', 'abc', true);
    expect(((await seen.seenRoute('GET', null)).body as Record<string, number>).abc).toBe(0);
  });
});
