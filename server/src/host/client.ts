import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { closeSync, mkdirSync, openSync, renameSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { errText } from '../../../shared/util.js';
import { lines, socketPath, type HostLine } from '../socket.js';
import type { HostRequest } from './protocol.js';

const MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'main.ts');
type Reply = (error: string | null, r?: unknown) => void;
type Push = Exclude<HostLine, { n: number }>;

const LOG_CAP = 20 * 1024 * 1024;

// Opens a log for appending; one over the cap first moves to <file>.1 (replacing the older copy), so it stays bounded.
export function openLog(file: string, cap = LOG_CAP) {
  if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > cap) renameSync(file, `${file}.1`);
  return openSync(file, 'a');
}

// The API server's link to the agent host. Starts the host when none answers, and reconnects when it restarts.
export class Host {
  connected = false;
  private send: ((v: unknown) => boolean) | null = null;
  private seq = 0;
  private waiting = new Map<number, Reply>();
  private spawned = 0;

  constructor(
    private port: number,
    private project: string,
    private on: { push: (l: Push) => void; up: () => void; down: () => void },
  ) {
    this.connect();
  }

  // The reply runs synchronously in line order, so broadcasts after it on the socket come after it here too.
  call(
    req: HostRequest,
    reply: Reply = () => {
      /* the caller wants no answer */
    },
  ) {
    if (!this.send) return reply('The agent host is restarting, try again in a moment');
    const n = ++this.seq;
    // A host that stops answering must not leave the request open for good.
    const timer = setTimeout(() => {
      if (this.waiting.delete(n)) reply('The agent host did not answer in time');
    }, 60_000);
    this.waiting.set(n, (err, r) => {
      clearTimeout(timer);
      reply(err, r);
    });
    // A socket that is closing drops the write, so the caller hears now, not after the timeout.
    if (!this.send({ n, ...req }) && this.waiting.delete(n)) {
      clearTimeout(timer);
      reply('The agent host is restarting, try again in a moment');
    }
  }

  // Asks again every `every` ms while the call fails and the host stays connected; a reconnect asks anew from `up`.
  callUntilOk(req: HostRequest, reply: (r: unknown) => void, every = 2000) {
    this.call(req, (err, r) => {
      if (!err) return reply(r);
      if (this.connected) setTimeout(() => this.callUntilOk(req, reply, every), every);
    });
  }

  req<T = unknown>(req: HostRequest) {
    return new Promise<T>((ok, fail) => this.call(req, (err, r) => (err ? fail(new Error(err)) : ok(r as T))));
  }

  notify(req: HostRequest) {
    this.send?.({ n: 0, ...req });
  }

  private connect() {
    const sock = net.connect(socketPath(this.port));
    sock.on('connect', () => {
      this.send = lines(sock, (v) => {
        const l = v as HostLine;
        if ('n' in l) {
          const reply = this.waiting.get(l.n);
          this.waiting.delete(l.n);
          reply?.(l.ok ? null : l.error, l.ok ? l.r : undefined);
        } else this.on.push(l);
      });
      this.connected = true;
      this.on.up();
    });
    sock.on('error', () => {
      /* the close event that follows an error reconnects */
    });
    sock.on('close', () => {
      const was = this.connected;
      this.connected = false;
      this.send = null;
      for (const reply of this.waiting.values()) reply('The agent host restarted, try again');
      this.waiting.clear();
      if (was) this.on.down();
      else if (Date.now() - this.spawned > 30_000) this.spawn();
      setTimeout(() => this.connect(), was ? 200 : 500);
    });
  }

  // Its own process group, so stopping or restarting the API server leaves the host and its Claude processes running.
  // A failed spawn must not throw out of the close handler, or the reconnect after it is never scheduled.
  private spawn() {
    this.spawned = Date.now();
    try {
      const logs = path.join(os.homedir(), '.agentview', 'logs');
      mkdirSync(logs, { recursive: true });
      const log = openLog(path.join(logs, 'host.log'));
      try {
        Bun.spawn([process.execPath, MAIN, this.project], {
          detached: true,
          stdin: 'ignore',
          stdout: log,
          stderr: log,
          // biome-ignore lint/style/noProcessEnv: the host it starts inherits the server's environment
          env: { ...process.env, PORT: String(this.port) },
        }).unref();
      } finally {
        closeSync(log);
      }
    } catch (err) {
      console.error(`agent host: ${errText(err)}`);
    }
  }
}
