import { chmodSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { bearerMatches, ensureAskToken, tokenReader } from './token.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'ask-token-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const mode = (f: string) => statSync(f).mode & 0o777;

describe('ask token', () => {
  it('creates a 64 character hex token with mode 600', () => {
    const file = path.join(dir, 'new');
    const token = ensureAskToken(file);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(mode(file)).toBe(0o600);
  });

  it('reuses an existing token', () => {
    const file = path.join(dir, 'reuse');
    const first = ensureAskToken(file);
    expect(ensureAskToken(file)).toBe(first);
  });

  it('tightens a 644 file to 600 and keeps its token', () => {
    const file = path.join(dir, 'wide');
    writeFileSync(file, 'abc\n');
    chmodSync(file, 0o644);
    expect(ensureAskToken(file)).toBe('abc');
    expect(mode(file)).toBe(0o600);
  });

  it('rereads the file when it changes and returns null when it is gone', () => {
    const file = path.join(dir, 'reread');
    writeFileSync(file, 'one');
    const read = tokenReader(file);
    expect(read()).toBe('one');
    writeFileSync(file, 'two');
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    expect(read()).toBe('two');
    rmSync(file);
    expect(read()).toBeNull();
  });

  it('accepts only the right bearer header', () => {
    const token = 'a'.repeat(64);
    expect(bearerMatches(`Bearer ${token}`, token)).toBe(true);
    expect(bearerMatches(`Bearer ${'b'.repeat(64)}`, token)).toBe(false);
    expect(bearerMatches('Bearer ', token)).toBe(false);
    expect(bearerMatches('Bearer short', token)).toBe(false);
    expect(bearerMatches(token, token)).toBe(false);
    expect(bearerMatches(null, token)).toBe(false);
    expect(bearerMatches(`Bearer ${token}`, null)).toBe(false);
  });
});
