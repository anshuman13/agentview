// One meeting search for the Search page, the palette and Android (SearchLogic.kt): match every word, then rank.
export type MeetingRow = {
  title?: string | null;
  people?: string | null;
  notes?: string | null;
  summary?: string | null;
  decisions?: string | null;
  starts_at?: number | null;
};

const lower = (s: string | null | undefined) => (s ?? '').toLowerCase();

const dayStart = (now: number) => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

// Every @person is in the meeting's people; the Search page, the palette and the Meetings page all use it.
export const attends = (row: Pick<MeetingRow, 'people'>, people: string[]) =>
  people.every((p) => lower(row.people).includes(lower(p)));

// Every word in the title, people, notes, summary or decisions, and every @person in the people. Every word in the title first, then some, then the rest;
// within a tier today's meetings by start, then upcoming soonest first, then past newest first, then undated.
export function searchMeetings<T extends MeetingRow>(
  rows: T[],
  words: string[],
  now = Date.now(),
  people: string[] = [],
): T[] {
  const ws = words.map(lower).filter(Boolean);
  const ps = people.map(lower).filter(Boolean);
  if (!ws.length && !ps.length) return [];
  const start = dayStart(now);
  const end = new Date(start).setDate(new Date(start).getDate() + 1);
  const when = (at: number | null | undefined) => (at == null ? 3 : at < start ? 2 : at < end ? 0 : 1);
  const scored: { row: T; tier: number; when: number; at: number }[] = [];
  for (const row of rows) {
    if (!attends(row, ps)) continue;
    const hay = [row.title, row.people, row.notes, row.summary, row.decisions].map(lower).join(' ');
    if (!ws.every((w) => hay.includes(w))) continue;
    const title = lower(row.title);
    const inTitle = ws.filter((w) => title.includes(w)).length;
    scored.push({
      row,
      tier: inTitle === ws.length ? 0 : inTitle > 0 ? 1 : 2,
      when: when(row.starts_at),
      at: row.starts_at ?? 0,
    });
  }
  return scored
    .sort((a, b) => a.tier - b.tier || a.when - b.when || (a.when === 2 ? b.at - a.at : a.at - b.at))
    .map((s) => s.row);
}
