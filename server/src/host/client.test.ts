import { expect, it } from 'bun:test';
import { closeSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Host, openLog } from './client.js';

// A hello that fails (a slow restore, an error while listing) must be asked again, or the server stays "restarting".
it('asks a connected host again until the call succeeds, and stops once it is gone', async () => {
  const host = Object.create(Host.prototype) as Host;
  let asked = 0;
  Object.assign(host, {
    connected: true,
    call: (_req: unknown, reply: (err: string | null, r?: unknown) => void) => {
      asked++;
      reply(asked < 3 ? 'not ready' : null, 'hi');
    },
  });
  expect(await new Promise((ok) => host.callUntilOk({ op: 'hello' }, ok, 1))).toBe('hi');
  expect(asked).toBe(3);
  asked = -10;
  host.connected = false;
  host.callUntilOk({ op: 'hello' }, () => undefined, 1);
  await new Promise((r) => setTimeout(r, 20));
  expect(asked).toBe(-9);
});

// DESK-15: host.log is appended to on every start; past the cap it moves to host.log.1, keeping one old copy.
it('rotates a log over the cap and keeps one old copy', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hostlog-'));
  const file = path.join(dir, 'host.log');
  writeFileSync(file, 'old');
  closeSync(openLog(file, 10));
  expect(readFileSync(file, 'utf8')).toBe('old');
  writeFileSync(file, 'x'.repeat(11));
  writeFileSync(`${file}.1`, 'older');
  closeSync(openLog(file, 10));
  expect(readFileSync(`${file}.1`, 'utf8')).toBe('x'.repeat(11));
  expect(readFileSync(file, 'utf8')).toBe('');
  rmSync(dir, { recursive: true });
});
