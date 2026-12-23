import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setObserveFile } from '../../shared/node/ntfy.js';
import { phoneKeys } from '../../shared/node/testPush.js';
import { ASSISTANT_DIR } from './config.js';
import { fromAllowedPage, serve } from './server.js';
import { HUB_URL } from './slack/slack.js';

test('fromAllowedPage lets the phone app and non-browser callers in, not other pages', () => {
  expect(fromAllowedPage({})).toBe(true);
  expect(fromAllowedPage({ origin: 'http://tauri.localhost' })).toBe(true);
  expect(fromAllowedPage({ origin: 'https://evil.test' })).toBe(false);
  expect(fromAllowedPage({ 'sec-fetch-site': 'cross-site' })).toBe(false);
});

test('the hub refuses a Host that is not this Mac', async () => {
  const server = serve(0, '127.0.0.1');
  const status = async (host: string) =>
    (await fetch(`http://127.0.0.1:${server.port}/nope`, { headers: { host } })).status;
  expect(await status('evil.test:7790')).toBe(403);
  expect(await status(`localhost:${server.port}`)).toBe(404);
  server.stop(true);
});

test('the phone registers its push address with Mordin, which answers with its own address', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'hub-push-'));
  const ntfy = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('{"healthy":true}') });
  const own = `http://127.0.0.1:${ntfy.port}`;
  writeFileSync(path.join(tmp, 'observe.json'), JSON.stringify({ ntfyServer: own }));
  setObserveFile(path.join(tmp, 'observe.json'));
  const server = serve(0, '127.0.0.1');
  const post = async (route: string, body: object, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${server.port}${route}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
  const good = { endpoint: `${own}/upAbc`, ...phoneKeys().keys };
  const file = path.join(ASSISTANT_DIR, 'push.json');
  expect((await post('/push', good, { origin: 'https://evil.test' })).status).toBe(403);
  expect(await post('/push', { ...good, endpoint: 'https://ntfy.sh/upAbc' })).toEqual({
    status: 400,
    body: { error: 'The endpoint is on another ntfy server', reason: 'other_server', hub: HUB_URL },
  });
  expect((await post('/push', { ...good, auth: 'x' })).status).toBe(400);
  expect(statSync(file, { throwIfNoEntry: false })).toBeUndefined();
  expect(await post('/push', good)).toEqual({ status: 200, body: { ok: true, reachable: true, hub: HUB_URL } });
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(await post('/push/remove', good)).toEqual({ status: 200, body: { ok: true, removed: true } });
  server.stop(true);
  ntfy.stop(true);
  rmSync(tmp, { recursive: true });
});
