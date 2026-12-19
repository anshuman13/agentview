import { afterEach, describe, expect, test } from 'bun:test';
import net from 'node:net';
import os from 'node:os';
import type { Server } from 'bun';
import { startAskListener } from './listener.js';

const servers: Server<undefined>[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.stop(true);
});

const ok = async (_req: Request, conn: { remote: string; port: number }) => Response.json({ remote: conn.remote });

function start(port = 0) {
  const s = startAskListener(port, ok, () => undefined);
  if (s) servers.push(s);
  return s;
}

// True only when a TCP connect succeeds; refused, unreachable or slow all count as not reached.
function reaches(host: string, port: number): Promise<boolean> {
  return new Promise((done) => {
    const sock = net.connect({ host, port });
    const end = (v: boolean) => {
      sock.destroy();
      done(v);
    };
    sock.setTimeout(1500, () => end(false));
    sock.once('connect', () => end(true));
    sock.once('error', () => end(false));
  });
}

function outsideAddresses(): string[] {
  return Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
    (list ?? [])
      .filter((a) => !a.internal)
      .map((a) => (a.family === 'IPv6' && a.scopeid ? `${a.address}%${name}` : a.address)),
  );
}

describe('ask listener', () => {
  test('binds to 127.0.0.1 only', async () => {
    const s = start();
    expect(s).not.toBeNull();
    if (!s) return;
    expect(s.hostname).toBe('127.0.0.1');
    const res = await fetch(`http://127.0.0.1:${s.port}/api/ask`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ remote: '127.0.0.1' });
    const reached = await Promise.all(outsideAddresses().map((a) => reaches(a, s.port ?? 0)));
    expect(reached.filter(Boolean)).toEqual([]);
  }, 10_000);

  test('answers 404 off the route and 405 for another method', async () => {
    const s = start();
    if (!s) throw new Error('no listener');
    const other = await fetch(`http://127.0.0.1:${s.port}/api/other`, { method: 'POST' });
    expect(other.status).toBe(404);
    const get = await fetch(`http://127.0.0.1:${s.port}/api/ask`);
    expect(get.status).toBe(405);
    expect(await get.json()).toEqual({ error: 'Use POST' });
  });

  test('a taken port logs and returns null', () => {
    const first = start();
    if (!first) throw new Error('no listener');
    const lines: string[] = [];
    const second = startAskListener(first.port ?? 0, ok, (m) => lines.push(m));
    expect(second).toBeNull();
    expect(lines).toEqual([`port ${first.port} in use, ask endpoint off`]);
  });
});
