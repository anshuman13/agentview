import { createHash } from 'node:crypto';
import { previousStep, saveStep, saveTurn } from './store.js';

export const RETRY_WINDOW_MS = 10 * 60_000;

export type Step = {
  id: string;
  chat: string;
  folder?: string | null;
  account?: string | null;
  provider?: string | null;
  tool: string;
  started: number;
  ended: number;
  ok: boolean;
  stopped?: boolean;
  error?: string | null;
  inputHash?: string | null;
  backfilled?: boolean;
};

export type Turn = { id: string; chat: string; folder?: string | null; started: number; ended: number; ok: boolean; backfilled?: boolean };

export type EarlierStep = { ok: boolean; stopped: boolean; ended: number };

const stable = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v) ?? 'null';
};

export function inputHash(input: unknown) {
  return createHash('sha1').update(stable(input)).digest('hex').slice(0, 16);
}

export function isRetry(earlier: EarlierStep | null, started: number) {
  return !!earlier && !earlier.ok && !earlier.stopped && started - earlier.ended <= RETRY_WINDOW_MS;
}

const firstLine = (s: string | null | undefined) => (s ? s.trim().split('\n')[0].slice(0, 200) : null);

export function recordStep(s: Step) {
  try {
    const stopped = !!s.stopped;
    const ok = s.ok && !stopped;
    const hash = s.inputHash ?? null;
    const retry = hash != null && isRetry(previousStep(s.chat, s.tool, hash, s.started), s.started);
    return saveStep({
      id: s.id,
      chat: s.chat,
      folder: s.folder ?? null,
      account: s.account ?? null,
      provider: s.provider ?? null,
      tool: s.tool,
      started: s.started,
      ended: s.ended,
      ok,
      stopped,
      retry,
      error: ok || stopped ? null : firstLine(s.error),
      inputHash: hash,
      backfilled: !!s.backfilled,
    });
  } catch (e) {
    console.error('[steps] record step failed:', e);
    return false;
  }
}

export function recordTurn(t: Turn) {
  try {
    return saveTurn({ id: t.id, chat: t.chat, folder: t.folder ?? null, started: t.started, ended: t.ended, ok: t.ok, backfilled: !!t.backfilled });
  } catch (e) {
    console.error('[steps] record turn failed:', e);
    return false;
  }
}
