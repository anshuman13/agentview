import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'bun:test';
import { removePid } from './pidFile.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'host-pid-'));

it('leaves a file that names another host', () => {
  const file = path.join(dir, 'b.sock.pid');
  writeFileSync(file, '99\n');
  removePid(file, 4242);
  expect(readFileSync(file, 'utf8').trim()).toBe('99');
});
