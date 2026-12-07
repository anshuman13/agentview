import { describe, expect, mock, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadStatus, setPeersFile } from '../shared/node/access.js';
import { refuseStrangers } from './peerGate';

setPeersFile(path.join(mkdtempSync(path.join(tmpdir(), 'peers-')), 'peers.json'));
loadStatus(JSON.stringify({ netbirdIp: '100.70.198.21/16', peers: { details: [] } }));

const destroyed = (remoteAddress: string | undefined, gate?: (addr?: string) => boolean) => {
  const destroy = mock(() => undefined);
  refuseStrangers({ remoteAddress, destroy }, gate);
  return destroy.mock.calls.length > 0;
};

describe('refuseStrangers', () => {
  test('drops a LAN address', () => {
    expect(destroyed('192.168.1.50')).toBe(true);
    expect(destroyed('::ffff:192.168.1.50')).toBe(true);
  });

  test('keeps this Mac', () => {
    expect(destroyed('127.0.0.1')).toBe(false);
    expect(destroyed('::1')).toBe(false);
    expect(destroyed('::ffff:127.0.0.1')).toBe(false);
  });

  test('drops a socket with no address', () => {
    expect(destroyed(undefined)).toBe(true);
  });

  test('drops an address the gate throws on', () => {
    expect(
      destroyed('127.0.0.1', () => {
        throw new Error('bad address');
      }),
    ).toBe(true);
  });
});
