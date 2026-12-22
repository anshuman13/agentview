import { expect, test } from 'bun:test';
import { fromAllowedPage, serve } from './server.js';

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
