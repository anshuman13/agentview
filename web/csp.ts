// The content security policy for the web page (a meta tag the build adds) and the desktop window (tauri.conf.json).
// Connect rules allow exactly the addresses the code reaches Macs on: same origin, localhost and NetBird names, any
// port. A CSP host source cannot name an IP range, so typed NetBird IPs are refused in the address field instead.
export type CspTarget = 'web' | 'desktop';

const MACS = ['http://localhost:*', 'http://*.netbird.cloud:*'];
const MAC_SOCKETS = ['ws://localhost:*', 'ws://*.netbird.cloud:*'];

export function cspDirectives(target: CspTarget): Record<string, string> {
  const desktop = target === 'desktop';
  // Web: everything is same-origin except the no-cors ping before switching Mac. Desktop: every call goes to the
  // chosen Mac, so fetch, EventSource, WebSocket and images all name the Mac hosts.
  const connect = desktop
    ? ["'self'", 'ipc:', 'http://ipc.localhost', ...MACS.flatMap((m, i) => [m, MAC_SOCKETS[i]])]
    : ["'self'", ...MACS];
  return {
    'default-src': "'self'",
    'script-src': "'self'",
    // React style props, CodeMirror, mermaid and xterm set inline styles; a nonce cannot cover style attributes.
    'style-src': "'self' 'unsafe-inline'",
    'img-src': ["'self'", 'data:', 'blob:', ...(desktop ? MACS : [])].join(' '),
    'font-src': "'self' data:",
    'connect-src': connect.join(' '),
    'frame-src': "'self'",
    'worker-src': "'self' blob:",
    'manifest-src': "'self'",
    'object-src': "'none'",
    'base-uri': "'self'",
    'form-action': "'self'",
  };
}

export const csp = (target: CspTarget) =>
  Object.entries(cspDirectives(target))
    .map(([k, v]) => `${k} ${v}`)
    .join('; ');
