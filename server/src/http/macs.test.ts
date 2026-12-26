import net from 'node:net';
import { afterEach, expect, it } from 'bun:test';
import { loadStatus } from '../../../shared/node/access.js';
import { reachable, whoIsAt } from './macs.js';

it('skips a peer that is still connecting and asks connected and idle ones', () => {
  expect(['Connected', 'Idle', undefined, 'Connecting'].map((status) => reachable({ status }))).toEqual([
    true,
    true,
    true,
    false,
  ]);
});

const netbird = (details: { fqdn: string; netbirdIp: string }[]) =>
  loadStatus(JSON.stringify({ fqdn: 'studio.example', netbirdIp: '192.0.2.1/16', peers: { details } }));

afterEach(() => {
  netbird([]);
});

it('names a peer by its NetBird name, whichever way its address was written', async () => {
  using mac = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ hostname: 'Laptop.local' }) });
  netbird([{ fqdn: 'localhost', netbirdIp: '192.0.2.77' }]);
  const laptop = { who: 'mac', name: 'Laptop', url: `http://localhost:${mac.port}` };
  expect(await whoIsAt('192.0.2.77', String(mac.port))).toEqual(laptop as never);
  expect(await whoIsAt(`http://LOCALHOST:${mac.port}/`, '7777')).toEqual(laptop as never);
});

it('sends nothing to a machine outside NetBird', async () => {
  let got = 0;
  const machine = net.createServer((s) => s.on('data', (d) => (got += d.length)));
  await new Promise<void>((up) => machine.listen(0, '127.0.0.1', up));
  const { port } = machine.address() as net.AddressInfo;
  netbird([{ fqdn: 'laptop.example', netbirdIp: '192.0.2.77' }]);
  expect(await whoIsAt(`127.0.0.1:${port}`, '7777')).toEqual({ who: 'stranger' });
  await new Promise((closed) => machine.close(closed));
  expect(got).toBe(0);
  expect(await whoIsAt(`127.0.0.1:${port}`, '7777')).toEqual({ who: 'nobody' });
});

it('answers for this Mac itself and refuses what is not an address', async () => {
  expect(await whoIsAt('192.0.2.1', '7777')).toMatchObject({ who: 'mac', url: 'http://studio.example:7777' });
  for (const text of ['', 'http://studio.example@evil.example', 'a.example/path', 'two words', 'a.example:99999'])
    expect(await whoIsAt(text, '7777')).toBeNull();
});
