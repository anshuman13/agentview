import { afterAll, describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { unstubAllGlobals } from '../../../testing';
import { trusted } from './api';

// Later test files expect the real globals, not this file's stubs.
afterAll(unstubAllGlobals);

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

// Server calls live in the feature API files and hub data folders (docs/architecture.md, Code shape).
it('calls fetchJson and postJson only from API files', () => {
  const src = path.join(__dirname, '..');
  const allowed = (f: string) => /Api\.ts$|^app\/api\.ts$|^hub\/(\w+\/)?data\/|\.test\.tsx?$/.test(f);
  const callers = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !allowed(f))
    .filter((f) => /\b(fetchJson|postJson)\b/.test(readFileSync(path.join(src, f), 'utf8')));
  expect(callers).toEqual([]);
});
