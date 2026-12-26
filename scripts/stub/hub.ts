// The hub behind the stub: the real hub's tables and sync (assistant/src/core) over an in-memory database with the rows
// of hubRows.ts, and those of hubLarge.ts with STUB_LARGE=1. What the app writes stays until the stub stops.
import { nextVersion, openDb } from '../../assistant/src/core/db';
import { type Change, applyChanges, exchange } from '../../assistant/src/core/sync';
import { spotOf } from '../../assistant/src/meetings/said';
import { TABLES } from '../../shared/tables';
import { TRANSCRIPTS, baseRows } from './hubRows';
import { largeRows } from './hubLarge';
import { tickRoutines } from './routines';

const db = openDb(':memory:');
const base = baseRows();
applyChanges(db, process.env.STUB_LARGE === '1' ? [...base, ...largeRows(base)] : base);

// The hub's answer to POST /api/assistant/sync.
export function hubSync(body: string) {
  const { since = 0, changes = [] } = JSON.parse(body || '{}') as { since?: number; changes?: Change[] };
  const reply = exchange(db, since, changes);
  tickRoutines(db);
  return reply;
}

// Deletes every row, or brings them all back, as a change that the next sync of an open window gets.
export function setHub(state: string): boolean {
  if (state !== 'empty' && state !== 'filled') return false;
  const gone = state === 'empty' ? 1 : 0;
  db.transaction(() => {
    for (const table of Object.keys(TABLES)) {
      const rows = db.prepare(`SELECT rowid AS n, field_times FROM ${table} WHERE deleted != ?`).all(gone) as {
        n: number;
        field_times: string;
      }[];
      const set = db.prepare(`UPDATE ${table} SET deleted = ?, field_times = ?, version = ? WHERE rowid = ?`);
      for (const r of rows) {
        const times = JSON.parse(r.field_times) as Record<string, number>;
        times.deleted = Math.max(Date.now(), (times.deleted ?? 0) + 1);
        set.run(gone, JSON.stringify(times), nextVersion(db), r.n);
      }
    }
  })();
  return true;
}

export const transcript = (u: URL) => {
  const text = TRANSCRIPTS[`${u.searchParams.get('profile')}:${u.searchParams.get('id')}`];
  return text ? { text } : null;
};

// The first line of each transcript that has every word, as the hub answers it.
export function searchTranscripts(u: URL) {
  const at = (name: string, or: number) => Number(u.searchParams.get(name)) || or;
  const [from, to] = [at('from', 0), at('to', Number.MAX_SAFE_INTEGER)];
  // The rows here have their times as text, those of the real hub as numbers.
  const start = db.prepare('SELECT starts_at FROM meetings WHERE profile = ? AND id = ? AND deleted = 0');
  const words = (u.searchParams.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const hits = Object.entries(TRANSCRIPTS).flatMap(([key, text]) => {
    const line = text.split('\n').find((l) => words.every((w) => l.toLowerCase().includes(w)));
    const [profile = '', ...rest] = key.split(':');
    const id = rest.join(':');
    const held = start.get(profile, id) as { starts_at: number | string | null } | null;
    const starts = new Date(held?.starts_at ?? 0).getTime();
    const inside = starts >= from && starts < to;
    return words.length && line && inside ? [{ profile, id, snippet: line, spot: spotOf(words, text) }] : [];
  });
  return { hits };
}
