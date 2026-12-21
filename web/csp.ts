// The content security policy for the web page, a meta tag the build adds. Connect rules allow exactly the addresses
// the code reaches Macs on: same origin, localhost and NetBird names, any port. A CSP host source cannot name an IP
// range, so typed NetBird IPs are refused in the address field instead.
const MACS = ['http://localhost:*', 'http://*.netbird.cloud:*'];

export function cspDirectives(): Record<string, string> {
  return {
    'default-src': "'self'",
    'script-src': "'self'",
    // React style props, CodeMirror, mermaid and xterm set inline styles; a nonce cannot cover style attributes.
    'style-src': "'self' 'unsafe-inline'",
    'img-src': "'self' data: blob:",
    'font-src': "'self' data:",
    // Everything is same-origin except the no-cors ping before switching Mac.
    'connect-src': ["'self'", ...MACS].join(' '),
    'frame-src': "'self'",
    'worker-src': "'self' blob:",
    'manifest-src': "'self'",
    'object-src': "'none'",
    'base-uri': "'self'",
    'form-action': "'self'",
  };
}

export const csp = () =>
  Object.entries(cspDirectives())
    .map(([k, v]) => `${k} ${v}`)
    .join('; ');
