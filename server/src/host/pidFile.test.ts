import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { expect, it } from 'bun:test';
import { hostPidFile, removePid, writePid } from './pidFile.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'host-pid-'));

it('names the file beside the socket', () => {
  expect(hostPidFile('/x/host-7777.sock')).toBe('/x/host-7777.sock.pid');
});

it('writes the pid and removes it on a clean exit', () => {
  const file = path.join(dir, 'a.sock.pid');
  writePid(file, 4242);
  expect(readFileSync(file, 'utf8').trim()).toBe('4242');
  removePid(file, 4242);
  expect(existsSync(file)).toBe(false);
});

it('leaves a file that names another host', () => {
  const file = path.join(dir, 'b.sock.pid');
  writeFileSync(file, '99\n');
  removePid(file, 4242);
  expect(readFileSync(file, 'utf8').trim()).toBe('99');
});

it('ignores a file that is already gone', () => {
  expect(() => removePid(path.join(dir, 'none.pid'), 1)).not.toThrow();
});
