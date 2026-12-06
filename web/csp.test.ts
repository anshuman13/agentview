import { describe, expect, test } from 'bun:test';
import tauri from '../app/src-tauri/tauri.conf.json';
import { csp, cspDirectives } from './csp';

describe('csp', () => {
  test('web connects to itself and Macs over http only', () => {
    expect(cspDirectives('web')['connect-src']).toBe("'self' http://localhost:* http://*.netbird.cloud:*");
  });

  test('desktop connects to Macs over http and ws plus Tauri ipc', () => {
    expect(cspDirectives('desktop')['connect-src']).toBe(
      "'self' ipc: http://ipc.localhost http://localhost:* ws://localhost:* http://*.netbird.cloud:* ws://*.netbird.cloud:*",
    );
  });

  test('scripts come only from the app itself', () => {
    for (const target of ['web', 'desktop'] as const) {
      expect(cspDirectives(target)['script-src']).toBe("'self'");
      expect(csp(target)).not.toMatch(/unsafe-eval/);
      expect(csp(target)).toContain("object-src 'none'");
    }
  });

  test('tauri.conf.json carries the desktop policy', () => {
    expect(tauri.app.security.csp).toEqual(cspDirectives('desktop'));
  });
});
