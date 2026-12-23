import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'bun:test';
import { setObserveFile } from '../../../shared/node/ntfy.js';
import { readTarget, setPushFile } from '../../../shared/node/pushTarget.js';
import { phoneKeys } from '../../../shared/node/testPush.js';
import { createRoutes, type RouteDeps } from './routes.js';

it('stores the push address of the phone with the address it called, and removes it', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'push-routes-'));
  const ntfy = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('{"healthy":true}') });
  const own = `http://127.0.0.1:${ntfy.port}`;
  writeFileSync(path.join(tmp, 'observe.json'), JSON.stringify({ ntfyServer: own }));
  setObserveFile(path.join(tmp, 'observe.json'));
  setPushFile(path.join(tmp, 'push.json'));
  const { dispatch } = createRoutes({ chats: () => new Map(), lastViewed: () => '' } as unknown as RouteDeps);
  const post = async (route: string, body: object) => {
    const url = new URL(`http://100.64.0.1:7777${route}`);
    const r = await dispatch(new Request(url, { method: 'POST', body: JSON.stringify(body) }), url, '::1');
    return { status: r.status, body: await r.json() };
  };
  const good = { endpoint: `${own}/upAbc`, ...phoneKeys().keys };
  expect((await post('/api/push', { ...good, endpoint: 'https://ntfy.sh/upAbc' })).body.reason).toBe('other_server');
  expect(await post('/api/push', { ...good, auth: 'x' })).toEqual({ status: 400, body: { error: 'Bad push keys' } });
  expect(await readTarget()).toBeNull();
  expect(await post('/api/push', good)).toEqual({ status: 200, body: { ok: true, reachable: true } });
  expect(await readTarget()).toEqual({ ...good, origin: 'http://100.64.0.1:7777' });
  expect((await post('/api/push/remove', { endpoint: `${own}/upOld` })).body.removed).toBe(false);
  expect((await post('/api/push/remove', { endpoint: good.endpoint })).body.removed).toBe(true);
  expect(await readTarget()).toBeNull();
  ntfy.stop(true);
  rmSync(tmp, { recursive: true });
});
