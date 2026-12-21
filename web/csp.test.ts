import { describe, expect, test } from 'bun:test';
import { csp, cspDirectives } from './csp';

describe('csp', () => {
  test('connects to itself and Macs over http only', () => {
    expect(cspDirectives()['connect-src']).toBe("'self' http://localhost:* http://*.netbird.cloud:*");
  });

  test('scripts come only from the app itself', () => {
    expect(cspDirectives()['script-src']).toBe("'self'");
    expect(csp()).not.toMatch(/unsafe-eval/);
    expect(csp()).toContain("object-src 'none'");
  });
});
