// A Sessions row: a state icon, a title and one muted fact. shared/fixtures/session-row.json holds the cases; android
// sessions/SessionRow.kt runs the same ones.

import type { BuildCardState } from '../protocol';

export type RowState = 'needs' | 'failed' | 'running' | 'done';

// The accessible name and tooltip of each state icon; an idle row has no icon.
export const ROW_STATE_LABEL: Record<RowState, string> = {
  needs: 'Needs you',
  failed: 'Failed',
  running: 'Running',
  done: 'Done',
};

export function buildState(state: BuildCardState): RowState {
  if (state === 'needs' || state === 'approval') return 'needs';
  if (state === 'done') return 'done';
  if (state === 'stopped') return 'failed';
  return 'running';
}

// The one icon on a chat folding its builds (oldest first): Needs you or Running when any build is, else the newest.
export function foldedState(states: BuildCardState[]): RowState | null {
  const all = states.map(buildState);
  if (all.includes('needs')) return 'needs';
  if (all.includes('running')) return 'running';
  return all.at(-1) ?? null;
}

export type FactRow =
  | { kind: 'chat'; lastModified: number }
  | { kind: 'build'; state: BuildCardState; done: number; total: number };

// The muted fact: a chat's age, a running build's "3 of 18", nothing for a build that is not running.
export function rowFact(row: FactRow, age: (t: number) => string): string {
  if (row.kind === 'chat') return age(row.lastModified);
  return buildState(row.state) === 'running' && row.total ? `${row.done} of ${row.total}` : '';
}

// The short age at the end of a Sessions row: "now", "49m", "3h", "2d", "5w", "1y" (shared/fixtures/row-age.json).
export function rowAge(t: number, now: number): string {
  const m = Math.max(0, Math.floor((now - t) / 60_000));
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  const d = Math.floor(m / 1440);
  return d < 7 ? `${d}d` : d < 365 ? `${Math.floor(d / 7)}w` : `${Math.floor(d / 365)}y`;
}

export const IDLE_GROUP_MS = 2 * 24 * 60 * 60 * 1000;

// A project group starts collapsed when it has no open chat and no chat in the last 2 days.
export const groupIdle = (open: number, last: number, now: number) => open === 0 && now - last > IDLE_GROUP_MS;
