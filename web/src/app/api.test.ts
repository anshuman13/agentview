import { afterAll, describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { stubGlobal, unstubAllGlobals } from '../../../testing';
import { macUrl, postJson, trusted } from './api';

// Later test files expect the real globals, not this file's stubs.
afterAll(unstubAllGlobals);

describe('macUrl', () => {
  const macbook = 'http://laptop.netbird.cloud:7777';

  it('opens the Mac the user sits at on localhost', () => {
    expect(macUrl({ url: macbook, self: true }, '7777')).toBe('http://localhost:7777');
    expect(macUrl({ url: macbook, self: true }, '')).toBe('http://localhost');
  });

  it('opens another Mac on its NetBird address', () => {
    expect(macUrl({ url: macbook, self: false }, '7777')).toBe(macbook);
    expect(macUrl({ url: macbook }, '7777')).toBe(macbook);
  });
});

describe('trusted', () => {
  it('accepts the names the content security policy allows', () => {
    expect(trusted('http://laptop.netbird.cloud:7777')).toBe(true);
    expect(trusted('http://localhost:7778')).toBe(true);
  });

  it('refuses IP addresses and other hosts, which the policy would block', () => {
    expect(trusted('http://100.64.1.2:7777')).toBe(false);
    expect(trusted('http://127.0.0.1:7777')).toBe(false);
    expect(trusted('https://laptop.netbird.cloud')).toBe(false);
    expect(trusted('http://example.com')).toBe(false);
  });
});

describe('postJson', () => {
  const sent: [string, RequestInit | undefined][] = [];
  stubGlobal('fetch', (url: string, init?: RequestInit) => {
    sent.push([url, init]);
    return Promise.resolve(new Response('{"ok":true}'));
  });

  it('posts the body as JSON and returns the parsed reply', async () => {
    sent.length = 0;
    expect(await postJson<{ ok: boolean }>('/api/x', { a: 1 })).toEqual({ ok: true });
    expect(sent).toEqual([
      ['/api/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' }],
    ]);
  });

  it('sends a bare POST without a body', async () => {
    sent.length = 0;
    await postJson('/api/y');
    expect(sent).toEqual([['/api/y', { method: 'POST' }]]);
  });
});

// Server calls live in the feature API files and hub data folders (docs/architecture.md, Code shape).
it('calls fetchJson and postJson only from API files', () => {
  const src = path.join(__dirname, '..');
  const allowed = (f: string) => /Api\.ts$|^app\/api\.ts$|^hub\/(\w+\/)?data\/|\.test\.tsx?$/.test(f);
  const callers = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !allowed(f))
    .filter((f) => /\b(fetchJson|postJson)\b/.test(readFileSync(path.join(src, f), 'utf8')));
  expect(callers).toEqual([]);
});
