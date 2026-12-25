import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sourceHash } from './state';

const root = mkdtempSync(path.join(os.tmpdir(), 'apps-source-'));
afterAll(() => rmSync(root, { recursive: true }));

test('the same source has the same hash, whenever it was written', () => {
  const file = path.join(root, 'main.rs');
  writeFileSync(file, 'one');
  const hash = sourceHash(root, ['main.rs', 'deleted.rs']);
  utimesSync(file, 1, 1);
  expect(sourceHash(root, ['main.rs'])).toBe(hash);
  writeFileSync(file, 'two');
  expect(sourceHash(root, ['main.rs'])).not.toBe(hash);
});
