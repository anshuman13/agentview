import { nextRun } from '../../../shared/tasks/schedule.js';

// What a job or routine row shows beyond its own fields, kept as JSON in the row's step field.
export type JobCard = {
  title: string;
  steps: { text: string; done: boolean }[];
  // What the job looks at right now, such as "Looking in Slack…".
  now: string | null;
  ask: { text: string; choices: string[] } | null;
  said: { ask: string; reply: string }[];
  session: { title: string; prompt: string } | null;
  started_at: number | null;
  ended_at: number | null;
  // For the next run after a question: what was found, the links it rests on and the milliseconds used.
  notes: string;
  links: string[];
  spent: number;
};

export type RoutineCard = {
  name: string;
  prompt: string;
  schedule: string;
  // The time in words. Null for a cron line, which the apps describe themselves.
  when: string | null;
  quiet: 0 | 1;
  tells: string;
};

export const newCard = (title: string, steps: string[] = []): JobCard => ({
  title,
  steps: steps.map((text) => ({ text, done: false })),
  now: null,
  ask: null,
  said: [],
  session: null,
  started_at: null,
  ended_at: null,
  notes: '',
  links: [],
  spent: 0,
});

export function readJson<T>(text: string | null): Partial<T> | null {
  try {
    const v = JSON.parse(text ?? '');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

const DAYS: Record<string, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

export function whenWords(schedule: string, now: number): string | null {
  const [kind, a, b] = schedule.trim().toLowerCase().split(/\s+/);
  if (kind === 'hourly') return 'Every hour';
  if (kind === 'daily') return `Every day ${a}`;
  if (kind === 'weekdays') return `Weekdays ${a}`;
  if (kind === 'weekly') return `Every ${DAYS[a]} ${b}`;
  const at = kind === 'once' ? nextRun(schedule, now) : null;
  if (at === null) return null;
  return `Once, ${new Date(at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} ${b}`;
}
