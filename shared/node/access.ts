import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec, execSync } from './exec.js';

const NETBIRD = ['/opt/homebrew/bin/netbird', '/usr/local/bin/netbird'].find((p) => existsSync(p)) ?? 'netbird';
const TTL = 15_000;
const RETRY = 2_000;

type NetbirdPeer = { fqdn: string; netbirdIp?: string; netbirdIpv6?: string };
export type NetbirdStatus = {
  daemonStatus?: string;
  fqdn?: string;
  management?: { error?: string };
  netbirdIp?: string;
  netbirdIpv6?: string;
  peers?: { details?: NetbirdPeer[] | null };
};

// Only this Mac and the peers NetBird lists may connect. The list comes from `netbird status --json`, refreshed every 15s, or after 2s following a failed fetch.
let status: NetbirdStatus | null = null;
let peers = new Set<string>();
let fetched = 0;
let fetching: Promise<NetbirdStatus | null> | null = null;

export function canon(addr: string) {
  const a = addr
    .split('%')[0]
    .split('/')[0]
    .replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, '$1')
    .replace(/^\[|\]$/g, '');
  if (!a.includes(':')) return a;
  try {
    return new URL(`http://[${a}]`).hostname.slice(1, -1);
  } catch {
    return a;
  }
}

export function loadStatus(json: string | null) {
  let next: NetbirdStatus | null = null;
  try {
    next = json ? (JSON.parse(json) as NetbirdStatus) : null;
  } catch {
    // Unreadable JSON leaves next null, which is handled below like a failed fetch.
  }
  if (!next) {
    // A failed fetch must not lock out peers that were listed a moment ago.
    fetched = Date.now() - (TTL - RETRY);
    return status;
  }
  fetched = Date.now();
  status = next;
  const all = [
    status.netbirdIp,
    status.netbirdIpv6,
    ...(status.peers?.details ?? []).flatMap((p) => [p.netbirdIp, p.netbirdIpv6]),
  ];
  peers = new Set(all.filter((x): x is string => !!x).map(canon));
  return status;
}

export function netbirdStatus(): Promise<NetbirdStatus | null> {
  if (Date.now() - fetched < TTL) return Promise.resolve(status);
  fetching ??= exec(NETBIRD, ['status', '--json'], { timeout: 5000, maxBuffer: 16 * 1024 * 1024 })
    .then(
      (r) => r.stdout,
      () => null,
    )
    .then((out) => {
      fetching = null;
      return loadStatus(out);
    });
  return fetching;
}

try {
  loadStatus(execSync(NETBIRD, ['status', '--json'], { timeout: 5000, maxBuffer: 16 * 1024 * 1024 }));
} catch {
  loadStatus(null);
}
setInterval(() => void netbirdStatus(), TTL).unref();

const loopback = (a: string) => a === '127.0.0.1' || a === '::1';

// Optional allow list of NetBird names, such as ["laptop", "phone"], in ~/.agentview/peers.json, read on every call so
// an edit applies without a restart. Missing: every listed peer may connect. Present but not a list of names: only
// this Mac, so a typo never opens access to the whole network.
let peersFile = path.join(os.homedir(), '.agentview/peers.json');
// Tests point the list at a temp file.
export const setPeersFile = (file: string) => {
  peersFile = file;
};
function namedPeers(): Set<string> | null {
  let text: string;
  try {
    text = readFileSync(peersFile, 'utf8');
  } catch {
    return null;
  }
  try {
    const list: unknown = JSON.parse(text);
    if (Array.isArray(list)) return new Set(list.filter((x): x is string => typeof x === 'string'));
  } catch {
    // Unreadable JSON falls through to the empty list below.
  }
  return new Set();
}

const self = (a: string) => a === canon(status?.netbirdIp ?? '') || a === canon(status?.netbirdIpv6 ?? '');

export const allowedPeer = (addr = '') => {
  const a = canon(addr);
  if (loopback(a)) return true;
  if (!peers.has(a)) {
    void netbirdStatus();
    return false;
  }
  const named = namedPeers();
  if (!named || self(a)) return true;
  const name = peerName(a);
  return !!name && named.has(name);
};

const short = (fqdn?: string) => fqdn?.split('.')[0] || undefined;

// The NetBird name of the device a request comes from, such as "desktop"; loopback is this Mac.
export const peerName = (addr = '') => {
  const a = canon(addr);
  if (loopback(a) || a === status?.netbirdIp || a === status?.netbirdIpv6) return short(status?.fqdn) ?? 'local';
  const p = status?.peers?.details?.find(
    (d) => (d.netbirdIp && canon(d.netbirdIp) === a) || (d.netbirdIpv6 && canon(d.netbirdIpv6) === a),
  );
  return short(p?.fqdn);
};

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname;
  } catch {
    return '';
  }
};

const allowedHost = (h: string) =>
  h === 'localhost' ||
  h.endsWith('.localhost') ||
  loopback(canon(h)) ||
  h.endsWith('.netbird.cloud') ||
  peers.has(canon(h));

// The Host must name this Mac or a NetBird peer, which refuses a page whose own domain resolves to this address.
export const allowedHostHeader = (host = '') => /^[\w.\-:[\]]+$/.test(host) && allowedHost(hostOf(`http://${host}`));

const sameOrigin = (origin: string, host: string) => {
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && u.host === host;
  } catch {
    return false;
  }
};

// The bundled app loads from its own origin and calls this server across origins.
export const APP_ORIGINS = new Set(['http://tauri.localhost', 'tauri://localhost']);
export const appOrigin = (h: RequestHeaders, addr?: string) =>
  h.origin && APP_ORIGINS.has(h.origin) && addr !== undefined && allowedPeer(addr) ? h.origin : undefined;

type RequestHeaders = { host?: string; origin?: string; 'sec-fetch-site'?: string; 'sec-fetch-mode'?: string };

// The page must be served by this server (Host allowed, Origin equal to it). Browsers send no Origin on plain GETs, so
// Sec-Fetch-Site catches cross-site image and script loads; cross-site navigations into AgentView stay allowed.
// The bundled app's origin is accepted when addr, the requester's address, is this Mac or a NetBird peer.
export const allowedRequest = (h: RequestHeaders, addr?: string) => {
  const host = h.host ?? '';
  if (!allowedHostHeader(host)) return false;
  if (appOrigin(h, addr)) return true;
  if (h.origin && !sameOrigin(h.origin, host)) return false;
  const site = h['sec-fetch-site'];
  return !site || site === 'same-origin' || site === 'none' || h['sec-fetch-mode'] === 'navigate';
};

// The address a request comes from. Vite proxies from loopback and adds X-Forwarded-For, which only loopback may claim.
export function requester(addr: string | undefined, forwardedFor: string | null) {
  const sock = canon(addr ?? '');
  const fwd = (forwardedFor ?? '').split(',')[0].trim();
  return loopback(sock) && fwd ? canon(fwd) : sock;
}

// The addresses the servers listen on: loopback and this Mac's own NetBird addresses, never a wildcard.
export const listenHosts = (s: NetbirdStatus | null = status) => [
  '127.0.0.1',
  '::1',
  ...[s?.netbirdIp, s?.netbirdIpv6].filter((x): x is string => !!x).map(canon),
];

// Calls start once per address in listenHosts. A NetBird address that is missing now (NetBird down at start) is added
// by the minute check once it appears. Throws when 127.0.0.1 cannot be bound. Returns the add step for tests.
export function listenOn(start: (hostname: string) => unknown, watch = true) {
  const up = new Set<string>();
  const add = () => {
    for (const h of listenHosts()) {
      if (up.has(h)) continue;
      try {
        start(h);
        up.add(h);
      } catch (err) {
        if (h === '127.0.0.1') throw err;
      }
    }
  };
  add();
  if (watch) setInterval(() => void netbirdStatus().then(add), 60_000).unref();
  return add;
}
