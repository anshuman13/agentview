import { allowedPeer } from '../shared/node/access.js';

type Socket = { remoteAddress?: string; destroy: () => unknown };

// Vite dev listens on every interface (host: true) and proxies /api and /ws from loopback, so the server sees this
// Mac for every proxied request. This drops a socket before any request is read unless it comes from this Mac or an
// allowed NetBird peer; an address the gate cannot judge is dropped too.
export function refuseStrangers(socket: Socket, allowed: (addr?: string) => boolean = allowedPeer) {
  let ok = false;
  try {
    ok = allowed(socket.remoteAddress);
  } catch {
    // Refused below.
  }
  if (!ok) socket.destroy();
}
