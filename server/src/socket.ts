import os from 'node:os';
import path from 'node:path';
import type { Socket } from 'node:net';
import type { ServerMessage } from '../../shared/protocol.js';
import { PORT } from './config.js';

export const socketPath = (port: number | string) => path.join(os.homedir(), '.mekk', `host-${port}.sock`);
export const SOCK = socketPath(PORT);

// Host to API: replies carry the request number; everything else is a broadcast, to one chat's viewers or to all.
export type HostLine =
  | { n: number; ok: true; r: unknown }
  | { n: number; ok: false; error: string }
  | { chat: string | null; m: ServerMessage }
  | { closed: string }
  | { alarm: { id: string; time: string; day?: string; label?: string } }
  | { page: { id: string; chat: string; picture?: true } };

// Newline-delimited JSON. Lines are handled synchronously in order, so a reply and the broadcasts after it keep their order.
export function lines(sock: Socket, on: (v: unknown) => void) {
  let buf = '';
  sock.setEncoding('utf8');
  sock.on('data', (chunk: string) => {
    buf += chunk;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        on(JSON.parse(line));
      } catch (err) {
        console.error('host line:', err);
      }
    }
  });
  return (v: unknown) => {
    if (!sock.writable) return false;
    sock.write(`${JSON.stringify(v)}\n`);
    return true;
  };
}
