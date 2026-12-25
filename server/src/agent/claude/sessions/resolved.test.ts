import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../../testing.js';

let home: string;
let resolved: typeof import('./resolved.js');

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'resolved-'));
  stubEnv('HOME', home);
  resolved = await import('./resolved.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('resolved questions route', () => {
  it('adds newest first and ignores a repeat', async () => {
    expect(await resolved.resolvedRoute('POST', 'a')).toEqual({ status: 200, body: { ok: true } });
    await resolved.resolvedRoute('POST', 'b');
    await resolved.resolvedRoute('POST', 'a');
    expect((await resolved.resolvedRoute('GET', null)).body).toEqual(['b', 'a']);
    expect(JSON.parse(fs.readFileSync(path.join(home, '.mekk', 'questions-resolved.json'), 'utf8'))).toEqual([
      'b',
      'a',
    ]);
  });

  it('keeps the newest 500', async () => {
    const full = Array.from({ length: 500 }, (_, i) => `k${499 - i}`);
    fs.writeFileSync(path.join(home, '.mekk', 'questions-resolved.json'), JSON.stringify(full));
    await resolved.resolvedRoute('POST', 'k500');
    await resolved.resolvedRoute('POST', 'k501');
    const list = (await resolved.resolvedRoute('GET', null)).body as string[];
    expect(list).toHaveLength(500);
    expect(list[0]).toBe('k501');
    expect(list[499]).toBe('k2');
  });
});
