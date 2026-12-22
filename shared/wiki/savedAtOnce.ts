import { hashId } from '../node/ids.js';
import { norm } from './claimMatch.js';

// Memories the learner saved without asking, because you said the words yourself. Their id holds the text they were
// saved with, so an edit shows.
const DAY = 86_400_000;
const KEPT_AFTER = 14 * DAY;
const HALF_LIFE = 14 * DAY;
const MIN_JUDGED = 6;
// A judgement worth a sixteenth stops counting. Nothing new is saved at once while the brake is on, so without an end
// a run of undone memories would hold it on for good.
const COUNTS_FOR = 4 * HALF_LIFE;

export type SavedRow = {
  id: string;
  text: string | null;
  state: string | null;
  updated_at: number;
  at?: number | null;
  decided_at?: number | null;
  superseded_by?: string | null;
  field_times?: string | null;
};

export const savedId = (text: string) => `said:${hashId(norm(text))}`;
export const isSavedAtOnce = (id: string) => id.startsWith('said:');

// Undone is a rejection; edited, or kept 14 days, is an approval. Null while neither has happened, and for a memory
// that was retired or replaced.
export function verdict(f: SavedRow, now: number): { undone: boolean; at: number } | null {
  if (!isSavedAtOnce(f.id)) return null;
  if (f.state === 'rejected') return { undone: true, at: f.decided_at ?? f.updated_at };
  if ((f.state ?? 'live') !== 'live' || f.superseded_by) return null;
  const times = JSON.parse(f.field_times || '{}') as Record<string, number>;
  if (f.text && savedId(f.text) !== f.id) return { undone: false, at: times.text ?? f.updated_at };
  // `at` moves when you confirm a memory, `added_by` never changes.
  const kept = (times.added_by ?? f.at ?? f.updated_at) + KEPT_AFTER;
  return now >= kept ? { undone: false, at: kept } : null;
}

// True when over half of at least 6 judged memories were undone, each counting half after 14 days.
export function brakeOn(rows: SavedRow[], now: number) {
  const judged = rows.flatMap((f) => verdict(f, now) ?? []).filter((v) => now - v.at < COUNTS_FOR);
  if (judged.length < MIN_JUDGED) return false;
  const weight = (list: typeof judged) => list.reduce((sum, v) => sum + 0.5 ** ((now - v.at) / HALF_LIFE), 0);
  return weight(judged.filter((v) => v.undone)) > weight(judged) / 2;
}
