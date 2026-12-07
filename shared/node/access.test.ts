import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  allowedPeer,
  allowedRequest,
  appOrigin,
  canon,
  listenHosts,
  listenOn,
  loadStatus,
  peerName,
  requester,
  setPeersFile,
} from './access.js';

const status = JSON.stringify({
  daemonStatus: 'Connected',
  netbirdIp: '100.70.198.21/16',
  netbirdIpv6: 'fd00:aaaa:bbbb:cccc:8881:f43d:373d:8268/64',
  peers: {
    details: [
      {
        fqdn: 'laptop.netbird.cloud',
        netbirdIp: '100.70.26.124',
        netbirdIpv6: 'fd00:aaaa:bbbb:cccc:b910:535d:54b3:3633',
      },
      { fqdn: 'phone.netbird.cloud', netbirdIp: '100.70.111.164' },
    ],
  },
});

// A temp allow list, so no test reads ~/.agentview/peers.json; absent unless a test writes it.
const file = path.join(mkdtempSync(path.join(tmpdir(), 'peers-')), 'peers.json');
beforeEach(() => {
  setPeersFile(file);
  loadStatus(status);
});

// Bun keeps a module mock for every later test file, so the real module goes back after this one.
const realExec = { ...(await import('./exec.js')) };
afterAll(() => vi.mock('./exec.js', () => realExec));

let fresh = 0;
async function freshAccess() {
  const answers: ((out: { stdout: string }) => void)[] = [];
  const exec = vi.fn(() => new Promise((ok) => answers.push(ok)));
  vi.mock('./exec.js', () => ({
    exec,
    execSync: () => {
      throw new Error('no netbird');
    },
  }));
  const mod: typeof import('./access.js') = await import(`./access.js?${++fresh}`);
  return { ...mod, exec, answers };
}

describe('allowedPeer', () => {
  it('accepts loopback and listed peers in any spelling', () => {
    expect(allowedPeer('127.0.0.1')).toBe(true);
    expect(allowedPeer('::1')).toBe(true);
    expect(allowedPeer('::ffff:127.0.0.1')).toBe(true);
    expect(allowedPeer('100.70.26.124')).toBe(true);
    expect(allowedPeer('::ffff:100.70.26.124')).toBe(true);
    expect(allowedPeer('100.70.198.21')).toBe(true);
    expect(allowedPeer('FD00:AAAA:BBBB:CCCC:B910:535D:54B3:3633')).toBe(true);
    expect(allowedPeer('fd00:aaaa:bbbb:cccc:b910:535d:54b3:3633%utun100')).toBe(true);
  });

  it('refuses the LAN, other CGNAT addresses and the NetBird prefix with an unknown host part', () => {
    expect(allowedPeer('192.168.1.20')).toBe(false);
    expect(allowedPeer('100.127.0.5')).toBe(false);
    expect(allowedPeer('100.70.0.9')).toBe(false);
    expect(allowedPeer('fd00:aaaa:bbbb:cccc::1')).toBe(false);
    expect(allowedPeer('fe80::1')).toBe(false);
    expect(allowedPeer('')).toBe(false);
    expect(allowedPeer(undefined)).toBe(false);
  });

  it('allows only loopback when NetBird is not running', async () => {
    const fresh = await freshAccess();
    fresh.loadStatus(null);
    expect(fresh.allowedPeer('127.0.0.1')).toBe(true);
    expect(fresh.allowedPeer('100.70.26.124')).toBe(false);
    fresh.loadStatus('not json');
    expect(fresh.allowedPeer('100.70.26.124')).toBe(false);
  });
});

describe('peers allow list', () => {
  afterEach(() => rmSync(file, { force: true }));

  it('allows every listed NetBird peer when the file is missing', () => {
    expect(allowedPeer('100.70.111.164')).toBe(true);
    expect(allowedPeer('100.70.26.124')).toBe(true);
  });

  it('allows only the named peers when set, read on each call', () => {
    writeFileSync(file, JSON.stringify(['laptop']));
    expect(allowedPeer('100.70.26.124')).toBe(true);
    expect(allowedPeer('100.70.111.164')).toBe(false);
    expect(allowedPeer('127.0.0.1')).toBe(true);
    expect(allowedPeer('100.70.198.21')).toBe(true);
    writeFileSync(file, JSON.stringify(['phone']));
    expect(allowedPeer('100.70.26.124')).toBe(false);
    expect(allowedPeer('100.70.111.164')).toBe(true);
  });

  it('refuses every other peer when the file cannot be read as a list', () => {
    writeFileSync(file, '{not json');
    expect(allowedPeer('100.70.26.124')).toBe(false);
    expect(allowedPeer('::1')).toBe(true);
  });
});

describe('failed status fetch', () => {
  it('keeps the listed peers', () => {
    loadStatus(null);
    expect(allowedPeer('100.70.26.124')).toBe(true);
    expect(peerName('100.70.26.124')).toBe('laptop');
    loadStatus('not json');
    expect(allowedPeer('100.70.111.164')).toBe(true);
  });

  it('drops a peer once a later fetch no longer lists it', () => {
    loadStatus(null);
    loadStatus(
      JSON.stringify({
        netbirdIp: '100.70.198.21',
        peers: { details: [{ fqdn: 'phone.netbird.cloud', netbirdIp: '100.70.111.164' }] },
      }),
    );
    expect(allowedPeer('100.70.111.164')).toBe(true);
    expect(allowedPeer('100.70.26.124')).toBe(false);
  });

  it('retries after 2s, and after 15s following a good fetch', async () => {
    vi.useFakeTimers();
    try {
      const fresh = await freshAccess();
      const calls = () => fresh.exec.mock.calls.length;
      fresh.loadStatus(null);
      const before = calls();
      void fresh.netbirdStatus();
      expect(calls()).toBe(before);
      vi.advanceTimersByTime(2000);
      void fresh.netbirdStatus();
      expect(calls()).toBe(before + 1);
      fresh.answers[before]({ stdout: status });
      for (let i = 0; i < 3; i++) await Promise.resolve();
      vi.advanceTimersByTime(14_000);
      void fresh.netbirdStatus();
      expect(calls()).toBe(before + 1);
      vi.advanceTimersByTime(1000);
      void fresh.netbirdStatus();
      expect(calls()).toBe(before + 2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('canon', () => {
  it('normalises address spellings', () => {
    expect(canon('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(canon('[FD00:0000:0000:0000:0000:0000:0000:0001]')).toBe('fd00::1');
    expect(canon('fe80::1%en0')).toBe('fe80::1');
    expect(canon('100.70.198.21/16')).toBe('100.70.198.21');
  });
});

describe('allowedRequest', () => {
  const own = (host: string) => ({ host, origin: `http://${host}` });

  it('accepts pages served by this server', () => {
    expect(allowedRequest(own('localhost:5173'))).toBe(true);
    expect(allowedRequest(own('127.0.0.1:7777'))).toBe(true);
    expect(allowedRequest(own('desktop.netbird.cloud:5173'))).toBe(true);
    expect(allowedRequest(own('100.70.26.124:5173'))).toBe(true);
    expect(allowedRequest(own('[fd00:aaaa:bbbb:cccc:b910:535d:54b3:3633]:5173'))).toBe(true);
    expect(allowedRequest({ host: 'localhost:7777' })).toBe(true);
    expect(allowedRequest({ host: 'localhost:7777', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' })).toBe(
      true,
    );
  });

  it('refuses other hosts, including DNS rebinding names', () => {
    expect(allowedRequest({ host: 'evil.example' })).toBe(false);
    expect(allowedRequest({ host: '192.168.1.5:7777' })).toBe(false);
    expect(allowedRequest({ host: 'localhost.evil.example' })).toBe(false);
    expect(allowedRequest({ host: 'evil@localhost:7777' })).toBe(false);
    expect(allowedRequest({ host: '' })).toBe(false);
  });

  it('refuses pages from other origins, even other local servers', () => {
    expect(allowedRequest({ host: 'localhost:7777', origin: 'http://localhost:3000' })).toBe(false);
    expect(allowedRequest({ host: 'localhost:7777', origin: 'http://evil.example' })).toBe(false);
    expect(allowedRequest({ host: 'localhost:7777', origin: 'null' })).toBe(false);
    expect(allowedRequest({ host: 'desktop.netbird.cloud:5173', origin: 'http://laptop.netbird.cloud:5173' })).toBe(
      false,
    );
    expect(allowedRequest({ host: 'localhost:7777', origin: 'https://localhost:7777' })).toBe(false);
  });

  it('refuses cross-site loads that carry no Origin, but lets navigations in', () => {
    expect(
      allowedRequest({ host: 'localhost:7777', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' }),
    ).toBe(false);
    expect(allowedRequest({ host: 'localhost:7777', 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors' })).toBe(
      false,
    );
    expect(
      allowedRequest({ host: 'localhost:7777', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }),
    ).toBe(true);
    expect(allowedRequest({ host: 'localhost:7777', 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' })).toBe(
      true,
    );
  });
});

describe('bundled app origin', () => {
  const app = (origin: string, extra = {}) => ({
    host: 'desktop.netbird.cloud:7777',
    origin,
    'sec-fetch-site': 'cross-site',
    'sec-fetch-mode': 'cors',
    ...extra,
  });

  it('is accepted from loopback and NetBird peers', () => {
    for (const origin of ['http://tauri.localhost', 'tauri://localhost']) {
      expect(allowedRequest(app(origin), '100.70.111.164')).toBe(true);
      expect(allowedRequest(app(origin), '127.0.0.1')).toBe(true);
      expect(appOrigin(app(origin), '100.70.111.164')).toBe(origin);
    }
  });

  it('is refused from other addresses or without one', () => {
    expect(allowedRequest(app('http://tauri.localhost'), '192.168.1.20')).toBe(false);
    expect(allowedRequest(app('http://tauri.localhost'))).toBe(false);
    expect(appOrigin(app('http://tauri.localhost'), '192.168.1.20')).toBeUndefined();
  });

  it('does not widen other origins or hosts', () => {
    expect(allowedRequest(app('http://evil.example'), '100.70.111.164')).toBe(false);
    expect(allowedRequest(app('https://tauri.localhost'), '100.70.111.164')).toBe(false);
    expect(allowedRequest(app('http://tauri.localhost', { host: 'evil.example' }), '100.70.111.164')).toBe(false);
  });
});

describe('requester', () => {
  it('trusts X-Forwarded-For only from the local proxy', () => {
    expect(requester('::ffff:127.0.0.1', '100.70.26.124')).toBe('100.70.26.124');
    expect(requester('127.0.0.1', '100.70.26.124, 10.0.0.1')).toBe('100.70.26.124');
    expect(requester('100.70.26.124', '127.0.0.1')).toBe('100.70.26.124');
    expect(requester('::ffff:100.70.26.124', null)).toBe('100.70.26.124');
    expect(requester('127.0.0.1', null)).toBe('127.0.0.1');
  });
});

describe('listenHosts', () => {
  it('lists loopback and this Mac’s NetBird addresses, never a wildcard', () => {
    expect(listenHosts(JSON.parse(status))).toEqual([
      '127.0.0.1',
      '::1',
      '100.70.198.21',
      'fd00:aaaa:bbbb:cccc:8881:f43d:373d:8268',
    ]);
  });

  it('is loopback only while NetBird is down', () => {
    expect(listenHosts(null)).toEqual(['127.0.0.1', '::1']);
    expect(listenHosts({ daemonStatus: 'Connected' })).toEqual(['127.0.0.1', '::1']);
  });
});

describe('listenOn', () => {
  it('starts each address once and retries one that failed', () => {
    const started: string[] = [];
    let fail = true;
    const add = listenOn((h) => {
      if (h === '100.70.198.21' && fail) throw new Error('EADDRNOTAVAIL');
      started.push(h);
    }, false);
    expect(started).toEqual(['127.0.0.1', '::1', 'fd00:aaaa:bbbb:cccc:8881:f43d:373d:8268']);
    fail = false;
    add();
    expect(started).toEqual(['127.0.0.1', '::1', 'fd00:aaaa:bbbb:cccc:8881:f43d:373d:8268', '100.70.198.21']);
  });

  it('throws when IPv4 loopback cannot be bound', () => {
    expect(() =>
      listenOn((h) => {
        if (h === '127.0.0.1') throw new Error('EADDRINUSE');
      }, false),
    ).toThrow('EADDRINUSE');
  });
});
