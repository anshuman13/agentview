// The morning brief card: today's brief per profile and its rows as Duet's "Topic: status" lines.
export type MorningRow = { section: string; title: string; meta: string; item?: string; meeting?: string };

export const MORNING_LABELS: Record<string, string> = {
  note: 'Note',
  meetings: 'Meetings',
  plan: 'Time',
  tasks: 'Tasks',
  waiting: 'Waiting',
  asks: 'Slack asks',
  said: 'You said',
  left: 'From last workday',
  closed: 'Closed by Codex',
  maybe: 'Maybe done',
};
const ORDER = Object.keys(MORNING_LABELS);
// Sections listed one task per row, so each opens its task; morningLines leaves them out.
export const TASK_SECTIONS = ['closed', 'maybe'];

const one = (r: MorningRow) => (r.meta ? `${r.title} (${r.meta})` : r.title);

export function taskRows(rows: MorningRow[], section: string) {
  return rows
    .filter((r) => r.section === section && r.item)
    .map((r) => ({ title: r.title, meta: r.meta, item: r.item! }));
}

export function morningLines(rows: MorningRow[]) {
  return ORDER.filter((s) => !TASK_SECTIONS.includes(s)).flatMap((section) => {
    const of = rows.filter((r) => r.section === section);
    if (!of.length) return [];
    const text =
      section === 'plan' || section === 'note'
        ? of.map(one).join(', ')
        : `${one(of[0])}${of.length > 1 ? ` and ${of.length - 1} more` : ''}`;
    return [{ label: MORNING_LABELS[section], text }];
  });
}

// The Morning brief section starts open before 12:00 local and folded from 12:00; the user's stored choice for today wins.
export function morningOpen(now: Date, choice: boolean | null | undefined) {
  return choice ?? now.getHours() < 12;
}

export function parseMorningRows(json: string | null | undefined): MorningRow[] {
  try {
    const list = JSON.parse(json || '[]');
    return Array.isArray(list)
      ? list
          .filter((r) => r && typeof r.title === 'string')
          .map((r) => ({
            section: String(r.section ?? ''),
            title: r.title,
            meta: String(r.meta ?? ''),
            ...(r.item ? { item: String(r.item) } : {}),
            ...(r.meeting ? { meeting: String(r.meeting) } : {}),
          }))
      : [];
  } catch {
    return [];
  }
}

type LiveItem = { id: string; status: string | null; deleted?: number | null };
type LiveMeeting = { id: string; starts_at: number | null; ends_at: number | null; deleted?: number | null };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The brief as it stands now: its ended meetings and its done, dismissed or deleted tasks drop out, and the headline counts what is left.
// Closed by Codex lists done tasks on purpose, so it stays.
export function liveMorning(rows: MorningRow[], items: LiveItem[], meetings: LiveMeeting[], now: number) {
  const gone = (r: MorningRow) => {
    if (r.section === 'meetings' && r.meeting) {
      const m = meetings.find((x) => x.id === r.meeting);
      return !!m && (!!m.deleted || (m.ends_at ?? m.starts_at ?? Infinity) <= now);
    }
    if (r.item && r.section !== 'closed') {
      const i = items.find((x) => x.id === r.item);
      return !!i && (!!i.deleted || i.status === 'done' || i.status === 'dismissed');
    }
    return false;
  };
  const left = rows.filter((r) => !gone(r));
  const meetingsLeft = left.filter((r) => r.section === 'meetings').length;
  const tasksOpen = left.filter((r) => r.section === 'tasks').length;
  const parts = [
    meetingsLeft ? `${plural(meetingsLeft, 'meeting')} left` : '',
    tasksOpen ? `${plural(tasksOpen, 'task')} open` : '',
  ].filter(Boolean);
  return { headline: `Now: ${parts.length ? parts.join(', ') : 'all clear'}`, rows: left };
}
