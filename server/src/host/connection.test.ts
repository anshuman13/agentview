import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { expect, test } from 'bun:test';
import { connection } from './connection.js';
import { lines } from '../socket.js';
import { apis, live } from './state.js';

const ask = (sock: string, req: object) =>
  new Promise<void>((ok) => {
    const c = net.connect(sock);
    const send = lines(c, () => ok());
    c.on('connect', () => send({ n: 1, ...req }));
    c.on('close', () => ok());
  });

test('only a connection that says hello joins the broadcasts', async () => {
  const sock = path.join(mkdtempSync(path.join(os.tmpdir(), 'av-')), 'host.sock');
  const server = net.createServer(
    connection(
      async () => null,
      () => undefined,
    ),
  );
  await new Promise<void>((ok) => server.listen(sock, ok));
  try {
    await ask(sock, { op: 'tool_call', id: 'c', name: 'set_status', args: {} });
    expect(apis.size).toBe(0);
    await ask(sock, { op: 'hello' });
    expect(apis.size).toBe(1);
  } finally {
    // The hello client never hangs up, so its broadcast entry would reach later test files.
    apis.clear();
    server.close();
  }
});

test('the list of chats goes out before the state of a chat', async () => {
  const sock = path.join(mkdtempSync(path.join(os.tmpdir(), 'av-')), 'host.sock');
  const said: string[] = [];
  live.set('c1', { chat: { view: () => said.push('state') } } as never);
  const server = net.createServer(
    connection(
      async () => null,
      () => said.push('live'),
    ),
  );
  await new Promise<void>((ok) => server.listen(sock, ok));
  try {
    await ask(sock, { op: 'state', id: 'c1' });
    expect(said).toEqual(['live', 'state']);
  } finally {
    live.delete('c1');
    server.close();
  }
});
