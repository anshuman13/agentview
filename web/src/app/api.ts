import { useSyncExternalStore } from 'react';
import { readText, saveText } from '../ui/util';

type Known = { url: string; name?: string };
type Shell = { macs?: () => string; remember?: (url: string, name: string) => void };

const KEY = 'agentview.url';
// Only names the content security policy allows (web/csp.ts): a CSP host source cannot name an IP range.
const TRUSTED = /^http:\/\/([a-z0-9-]+\.netbird\.cloud|localhost)(:\d{1,5})?$/i;

export const shell = () => (window as { AgentViewShell?: Shell }).AgentViewShell;

// The bundled app loads from the app's own origin and talks to a Mac; a page a Mac serves uses relative URLs.
export const bundled =
  typeof location !== 'undefined' && (location.hostname === 'tauri.localhost' || location.protocol === 'tauri:');

export const trusted = (url: string) => TRUSTED.test(url);

// A Mac cannot reach its own NetBird address, so the Mac the user sits at (self) opens on localhost.
export const macUrl = (m: { url: string; self?: boolean }, port: string) =>
  m.self ? `http://localhost${port ? `:${port}` : ''}` : m.url;

export function knownMacs(): Known[] {
  try {
    return (JSON.parse(shell()?.macs?.() ?? '[]') as Known[]).filter((m) => trusted(m.url));
  } catch {
    return [];
  }
}

const read = () => readText(KEY)?.replace(/:5173$/, ':7777') || '';

let base = bundled ? read() || knownMacs()[0]?.url || 'http://localhost:7777' : '';
const listeners = new Set<() => void>();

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

// A POST with no body sends no content-type.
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

export function setApiBase(url: string) {
  base = url.replace(/\/+$/, '');
  saveText(KEY, base);
  for (const l of listeners) l();
}

export const useApiBase = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => base,
  );

const reported = new Map<string, number>();

// Logs a client error in the server log, once per message per minute.
export function reportClientError(err: unknown) {
  const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const now = Date.now();
  if (now - (reported.get(message) ?? -Infinity) < 60_000) return;
  reported.set(message, now);
  postJson('/api/client-error', { message, stack: err instanceof Error ? err.stack : undefined }).catch(() => null);
}
