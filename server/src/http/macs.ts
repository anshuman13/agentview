import net from 'node:net';
import os from 'node:os';
import { execSync } from '../../../shared/node/exec.js';
import { canon, netbirdStatus, type NetbirdStatus } from '../../../shared/node/access.js';
import type { AddressOwner, Mac } from '../../../shared/protocol.js';
import { loadSettings, type Settings } from '../settings.js';

const MACS_TTL = 5_000;

function netbirdProblem(d: NetbirdStatus) {
  if (d.daemonStatus === 'Connected') return undefined;
  if (/login has expired/i.test(d.management?.error ?? ''))
    return 'NetBird login on this Mac has expired. Run netbird up to sign in again.';
  if (d.daemonStatus === 'NeedsLogin') return 'NetBird on this Mac is not signed in. Run netbird up.';
  return `NetBird on this Mac is ${d.daemonStatus ?? 'not connected'}.`;
}

export const macName = (hostname: string) => hostname.replace(/\.local$/, '');

export const thisMac = (() => {
  try {
    return execSync('scutil', ['--get', 'LocalHostName'], { timeout: 2000 }).trim() || macName(os.hostname());
  } catch {
    return macName(os.hostname());
  }
})();

export const macLabel = (s: Settings = loadSettings()) =>
  (typeof s.macLabel === 'string' && s.macLabel.trim()) || thisMac;

export const validMacLabel = (v: unknown): v is string =>
  typeof v === 'string' && v.trim().length <= 64 && !/\p{Cc}/u.test(v);

type Found = { name: string; url: string; running: number; phone: boolean; ips: string[] };

async function probe(fqdn: string, ips: string[], port: string): Promise<Found | null> {
  if (!/^[a-z0-9.-]+$/i.test(fqdn)) return null;
  const url = `http://${fqdn}:${port}`;
  try {
    const res = await fetch(`${url}/api/connect?peer=1`, { redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (!res.ok || Number(res.headers.get('content-length') ?? 0) > 4096) return null;
    const d = (await res.json()) as { hostname?: unknown; running?: unknown; phone?: unknown };
    if (typeof d.hostname !== 'string' || !d.hostname || d.hostname.length > 64) return null;
    return {
      name: macName(d.hostname),
      url,
      running: typeof d.running === 'number' ? d.running : 0,
      phone: d.phone === true,
      ips,
    };
  } catch {
    return null;
  }
}

let cached: { at: number; port: string; found: Promise<Found[]> } | undefined;
let refreshing: Promise<Found[]> | undefined;

// A stale list is answered at once while a new probe runs, since a sleeping peer holds a probe for its full timeout.
function findMacs(port: string) {
  const last = cached?.port === port ? cached : undefined;
  if (last && Date.now() - last.at < MACS_TTL) return last.found;
  refreshing ??= probeMacs(port);
  const found = refreshing;
  found.then(
    () => {
      cached = { at: Date.now(), port, found };
      refreshing = undefined;
    },
    () => {
      refreshing = undefined;
    },
  );
  return last?.found ?? found;
}

// A peer NetBird is still connecting to is switched off or gone, and would hold the first list for the full timeout.
// Lazy peers read Idle and are asked, which wakes them.
export const reachable = (p: { status?: string }) => p.status !== 'Connecting';

function probeMacs(port: string) {
  return netbirdStatus().then((s) =>
    Promise.all(
      (s?.peers?.details ?? [])
        .filter(reachable)
        .map((p) => probe(p.fqdn, [p.netbirdIp, p.netbirdIpv6].filter((x): x is string => !!x).map(canon), port)),
    ).then((all) => all.filter((m): m is Found => m !== null)),
  );
}

export async function otherMacs(port: string, from: string): Promise<{ macs: Mac[]; problem?: string }> {
  const [found, status] = await Promise.all([findMacs(port), netbirdStatus()]);
  const macs = found.map(({ ips, phone: _, ...m }) => ({ ...m, self: ips.includes(from) }));
  return { macs, problem: status ? netbirdProblem(status) : 'NetBird is not running on this Mac.' };
}

// Whether the phone app has connected to another Mac.
export const peerPhone = (port: string) => findMacs(port).then((found) => found.some((m) => m.phone));

export const peerMacs = (port: string) => findMacs(port).then((found) => found.map((m) => m.url));

// Whether a machine takes a connection there. Nothing is sent to it.
const answers = (host: string, port: number) =>
  new Promise<boolean>((done) => {
    const socket = net.connect({ host, port });
    const end = (yes: boolean) => {
      socket.destroy();
      done(yes);
    };
    socket.setTimeout(3000, () => end(false));
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });

const ADDRESS = /^(?:https?:\/\/)?([a-z0-9.-]+|\[[0-9a-f:.]+\])(?::(\d{1,5}))?\/?$/i;

// Who is at an address another app gave the phone; null when it is not an address. Only a NetBird peer is asked for its
// name, and `url` is by its NetBird name: a name of someone else's can lead the phone elsewhere than it led this Mac.
export async function whoIsAt(address: string, ownPort: string): Promise<AddressOwner | null> {
  const [, host, port = ownPort] = ADDRESS.exec(address.trim()) ?? [];
  if (!host || Number(port) > 65535) return null;
  const at = canon(host.toLowerCase());
  const is = (p: { fqdn?: string; netbirdIp?: string; netbirdIpv6?: string }) =>
    p.fqdn?.toLowerCase() === at || [p.netbirdIp, p.netbirdIpv6].some((ip) => !!ip && canon(ip) === at);
  const status = await netbirdStatus();
  // A Mac cannot reach its own NetBird address, so it answers for itself.
  if (status?.fqdn && is(status) && port === ownPort)
    return { who: 'mac', name: macLabel(), url: `http://${status.fqdn}:${port}` };
  const peer = status?.peers?.details?.find(is);
  if (!peer) return { who: (await answers(at, Number(port))) ? 'stranger' : 'nobody' };
  const found = await probe(peer.fqdn, [], port);
  return found ? { who: 'mac', name: found.name, url: found.url } : { who: 'nobody' };
}
