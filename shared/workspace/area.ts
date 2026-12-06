export const AREAS = ['task', 'meeting', 'knowledge', 'job', 'travel', 'finance'] as const;
export type Area = (typeof AREAS)[number];

const BY_KEY: Record<string, Area> = {
  today: 'task',
  overview: 'task',
  tasks: 'task',
  goals: 'task',
  summary: 'task',
  meetings: 'meeting',
  wiki: 'knowledge',
  jobs: 'job',
  travel: 'travel',
  finance: 'finance',
};

export const areaOf = (key: string): Area | null => BY_KEY[key] ?? null;

export const areaVar = (key: string): string | null => {
  const a = areaOf(key);
  return a ? `var(--c-${a})` : null;
};
