import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { patchViteClient } from './viteClientPatch';

// The installed Vite client: a Vite bump that renames these lines fails here instead of reloading on every reconnect.
const clientPath = path.join(
  path.dirname(createRequire(import.meta.url).resolve('vite/package.json')),
  'dist/client/client.mjs',
);
const installed = readFileSync(clientPath, 'utf8');

// The Vite 6 shape: space indented, as the first version of the rewrite expected.
const vite6 = `
        if (hasDocument && !willUnload) {
          const socket = payload.data.webSocket;
          const url = new URL(socket.url);
          url.search = "";
          await waitForSuccessfulPing(url.href);
          location.reload();
        }`;

describe('patchViteClient', () => {
  test('rewrites the installed Vite client', () => {
    const out = patchViteClient(installed);
    expect(out).toBeDefined();
    expect(out).not.toBe(installed);
    expect(out).toContain('await reloadWhenChanged(lostAt);');
    expect(out).toContain('const lostAt = Date.now() - 5e3;');
    expect(out).toContain('async function reloadWhenChanged(since)');
  });

  test('rewrites the Vite 6 shape', () => {
    const out = patchViteClient(vite6);
    expect(out).toContain('await reloadWhenChanged(lostAt);');
    expect(out).not.toMatch(/waitForSuccessfulPing\(url\.href\);\s*location\.reload\(\)/);
  });

  test('returns undefined when the lines are gone', () => {
    expect(patchViteClient(vite6.replace('location.reload()', 'window.location.reload()'))).toBeUndefined();
    expect(patchViteClient(vite6.replace('const socket = payload.data.webSocket;', ''))).toBeUndefined();
  });
});
