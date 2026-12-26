import { HOUR, dayStart } from '../time.js';

// How a task's due day changed, kept by the hub as JSON in the `moves` column so that both apps can say when it was first
// due. from and to are due times, at is when it moved. Nights in a row that Mekk moved it are one entry with their number.
export type Move = { at: number; from: number | null; to: number | null; by: 'you' | 'mekk'; times?: number };

// The first one stays, as it holds the first due day.
const KEPT = 30;

export function movesOf(json: unknown): Move[] {
  try {
    const list: unknown = JSON.parse(String(json ?? '[]'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

const dueOf = (at: unknown) =>
  at !== null && at !== undefined && String(at).trim() !== '' && Number.isFinite(Number(at)) ? Number(at) : null;

const dayOf = (at: number | null) => (at === null ? null : dayStart(at));

export type Moved = { at: unknown; rolled_from?: unknown; moves?: unknown };

// The list after the task goes from its due time to another one. A new time on the same day is no move, and neither is
// the first date a task gets. An Undo takes the last entry back.
export function moved(row: Moved, to: unknown, by: Move['by'], now: number): Move[] {
  const list = movesOf(row.moves);
  const [from, due, first] = [dueOf(row.at), dueOf(to), dueOf(row.rolled_from)];
  // Rolled before the hub kept this list.
  if (!list.length && first !== null && from !== null && dayOf(first) !== dayOf(from))
    list.push({ at: first, from: first, to: from, by: 'mekk' });
  if (dayOf(from) === dayOf(due) || (from === null && !list.length)) return list;
  const last = list.at(-1);
  if (by === 'you' && last?.by === 'you' && last.from === due && last.to === from && now - last.at < HOUR)
    return list.slice(0, -1);
  if (by === 'mekk' && last?.by === 'mekk')
    return [...list.slice(0, -1), { ...last, to: due, times: (last.times ?? 1) + 1 }];
  const next = [...list, { at: now, from, to: due, by }];
  return next.length > KEPT ? [next[0], ...next.slice(1 - KEPT)] : next;
}
