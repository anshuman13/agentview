import { describe, expect, it } from 'bun:test';
import type { ClientMessage } from '../../../shared/protocol.js';
import { streamRoutes } from './chatRoutes.js';
import type { RouteDeps } from './routeTypes.js';

const cmd = async (taken: Promise<unknown> | undefined) => {
  const url = new URL('http://h/api/cmd?cid=c&chat=a');
  const d = { streams: new Map([['c', {}]]), chats: () => new Map(), handleCommand: () => taken };
  const body: ClientMessage = { type: 'prompt', text: 'hi', id: '1' };
  return streamRoutes(d as unknown as RouteDeps)['POST /api/cmd'].run({
    req: new Request(url, { method: 'POST' }),
    url,
    body,
  } as never);
};

describe('POST /api/cmd', () => {
  it('answers a prompt the agent host did not take with its error', async () => {
    const away = 'The agent host is restarting, try again in a moment';
    expect(await cmd(Promise.reject(new Error(away)))).toEqual({ status: 503, body: { error: away } });
    const closed = 'This chat was closed';
    expect(await cmd(Promise.reject(new Error(closed)))).toEqual({ status: 409, body: { error: closed } });
  });

  it('confirms one it took', async () => {
    expect(await cmd(Promise.resolve())).toEqual({ ok: true });
    expect(await cmd(undefined)).toEqual({ ok: true });
  });
});
