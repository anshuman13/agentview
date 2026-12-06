import { expect, it } from 'bun:test';
import { Host } from './client.js';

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
