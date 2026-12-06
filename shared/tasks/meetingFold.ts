// What a Meetings row needs to know to fold: in a recurring series, has notes, a recording, linked actions, running now.
export type FoldFacts = { series: boolean; notes: boolean; recorded: boolean; actions: boolean; live: boolean };

export type FoldEntry<M> = { kind: 'meeting'; m: M } | { kind: 'fold'; rows: M[] };

// A routine meeting is a recurring one with nothing to look at: no notes, no recording, no actions, not running.
export const isRoutine = (f: FoldFacts) => f.series && !f.notes && !f.recorded && !f.actions && !f.live;

// One day's meetings in time order; two or more routine ones fold into one entry where the first of them sat.
export function foldMeetings<M>(rows: M[], facts: (m: M) => FoldFacts): FoldEntry<M>[] {
  const routine = rows.filter((m) => isRoutine(facts(m)));
  if (routine.length < 2) return rows.map((m) => ({ kind: 'meeting', m }));
  const out: FoldEntry<M>[] = [];
  for (const m of rows) {
    if (m === routine[0]) out.push({ kind: 'fold', rows: routine });
    else if (!routine.includes(m)) out.push({ kind: 'meeting', m });
  }
  return out;
}

export const foldLabel = (n: number) => `${n} routine meetings`;
