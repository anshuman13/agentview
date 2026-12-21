type Shell = { remember?: (url: string, name: string) => void };

export const shell = () => (window as { AgentViewShell?: Shell }).AgentViewShell;

// A Mac cannot reach its own NetBird address, so the Mac the user sits at (self) opens on localhost.
export const macUrl = (m: { url: string; self?: boolean }, port: string) =>
  m.self ? `http://localhost${port ? `:${port}` : ''}` : m.url;

// A page a Mac serves uses relative URLs.
const base: string = '';

export const apiBase = () => base;

// gh and MCP reads on the server may take 60 s before they answer.
export const SLOW_READ_MS = 70_000;

// The parsed JSON body; throws the server's error, or `Request failed (status)` when the body has none or is not JSON.
// A read with no signal of its own gives up when its headers take longer than timeoutMs (the body may take longer);
// writes wait, so a commit with slow hooks is not cut off.
export async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = 20_000): Promise<T> {
  const get = !init?.method || init.method === 'GET';
  const ctrl = get && !init?.signal ? new AbortController() : null;
  const timer =
    ctrl && setTimeout(() => ctrl.abort(new DOMException('The operation timed out.', 'TimeoutError')), timeoutMs);
  const r = await fetch(url, ctrl ? { ...init, signal: ctrl.signal } : init).finally(
    () => timer && clearTimeout(timer),
  );
  const body = await r.json().catch(() => null);
  if (!r.ok || body?.error) throw new Error(body?.error ?? `Request failed (${r.status})`);
  return body as T;
}
export const apiUrl = (path: string) => base + path;

export const postJson = <T>(path: string, body?: unknown) =>
  fetchJson<T>(
    apiUrl(path),
    body === undefined
      ? { method: 'POST' }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
  );
export const wsUrl = (query: string) =>
  `${base ? base.replace(/^http/, 'ws') : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`}/ws?${query}`;
export const macOrigin = () => base || location.origin;
export const macPort = () => (base ? new URL(base).port : location.port);

export const useApiBase = () => base;

const reported = new Map<string, number>();

export function reportClientError(err: unknown) {
  const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const now = Date.now();
  if (now - (reported.get(message) ?? -Infinity) < 60_000) return;
  reported.set(message, now);
  postJson('/api/client-error', { message, stack: err instanceof Error ? err.stack : undefined }).catch(() => null);
}
