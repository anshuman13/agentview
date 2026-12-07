import { afterEach, describe, expect, test } from 'bun:test';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { pidLock } from '../../../shared/node/pidLock.js';
import { takeOver } from './takeover.js';

const dirs: string[] = [];
const servers: net.Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'takeover-'));
  dirs.push(dir);
  return dir;
}

const served = (sock: string) => () =>
  new Promise<boolean>((ok) => {
    const probe = net
      .connect(sock)
      .on('connect', () => {
        probe.destroy();
        ok(true);
      })
      .on('error', () => ok(false));
  });

// One host: a real server on the socket path, sharing the lock file with the other host.
function host(sock: string, lock: { lock: () => boolean; unlock: () => void }) {
  const server = net.createServer();
  servers.push(server);
  const listen = () =>
    new Promise<NodeJS.ErrnoException | null>((ok) => {
      const onError = (err: NodeJS.ErrnoException) => ok(err);
      server.once('error', onError).listen(sock, () => {
        server.off('error', onError);
        ok(null);
      });
    });
  const probe = served(sock);
  return {
    server,
    // Both hosts probe before either unlinks, as when two spawn within milliseconds.
    run: () =>
      takeOver({
        listen,
        served: probe,
        unlink: () => unlinkSync(sock),
        lock: lock.lock,
        unlock: lock.unlock,
      }),
  };
}

describe('takeOver', () => {
  test('two hosts on one stale socket: exactly one serves, and it is reachable', async () => {
    const dir = tmp();
    const sock = path.join(dir, 'host.sock');
    writeFileSync(sock, '');
    const file = path.join(dir, 'host.sock.lock');
    const a = host(
      sock,
      pidLock(file, () => true),
    );
    const b = host(
      sock,
      pidLock(file, () => true),
    );
    const won = await Promise.all([a.run(), b.run()]);
    expect(won.filter(Boolean)).toHaveLength(1);
    const winner = won[0] ? a : b;
    expect(winner.server.listening).toBe(true);
    expect(await served(sock)()).toBe(true);
    expect(existsSync(file)).toBe(false);
  });

  test('a free socket is taken without the lock', async () => {
    const sock = path.join(tmp(), 'host.sock');
    let locked = false;
    const h = host(sock, {
      lock: () => (locked = true),
      unlock: () => undefined,
    });
    expect(await h.run()).toBe(true);
    expect(locked).toBe(false);
  });

  test('a live host keeps the socket', async () => {
    const dir = tmp();
    const sock = path.join(dir, 'host.sock');
    const a = host(sock, pidLock(path.join(dir, 'l')));
    expect(await a.run()).toBe(true);
    const b = host(sock, pidLock(path.join(dir, 'l')));
    expect(await b.run()).toBe(false);
  });
});

describe('pidLock', () => {
  test('a lock held by a live pid is refused, a dead one is stale and taken', () => {
    const file = path.join(tmp(), 'lock');
    writeFileSync(file, '424242');
    expect(pidLock(file, () => true).lock()).toBe(false);
    const lock = pidLock(file, () => false);
    expect(lock.lock()).toBe(true);
    lock.unlock();
    expect(existsSync(file)).toBe(false);
  });
});
