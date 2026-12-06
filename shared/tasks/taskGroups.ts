// Which Tasks list group a task sits in and the order of the groups (Android tasks/TaskGroups.kt). Today holds overdue
// and due today; an undated task the hub added from a thread sits in its source group; then Later, No date and Done.
export type GroupTask = { status: string | null; at: number | null; group_name?: string | null };

export const SOURCE_MORE = 3;
const FIXED: Record<string, number> = { Today: 0, 'Direct messages': 2, Mail: 3, Later: 4, 'No date': 5, Done: 6 };

export function taskGroup(t: GroupTask, endOfToday: number): string | null {
  if (t.status === 'done') return 'Done';
  if (t.status !== 'open') return null;
  if (t.at != null) return t.at < endOfToday ? 'Today' : 'Later';
  const source = t.group_name?.trim();
  return source || 'No date';
}

export const groupRank = (name: string) => FIXED[name] ?? 1;

export function groupOrder(names: string[]): string[] {
  return [...new Set(names)].sort((a, b) => groupRank(a) - groupRank(b) || a.localeCompare(b));
}
