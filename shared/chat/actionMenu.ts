import { UNTITLED } from '../util';
// Which of a meeting action's menu items show for its status, on web and Android. Assign also needs the action's meeting. Delete shows for every status.
export function actionMenu(status: string): { notMine: boolean; assign: boolean; snooze: boolean } {
  const live = status === 'open' || status === 'suggested';
  return { notMine: live, assign: status === 'open', snooze: live };
}

// The More menu keys of a task row wherever it shows, in order. late (due before today) only counts for open and suggested rows.
export function taskMenu(status: string, late: boolean): string[] {
  const live = status === 'open' || status === 'suggested';
  return [
    'open',
    ...(live && late ? ['moveToday'] : []),
    ...(live ? ['snooze', 'tomorrow'] : []),
    ...(status === 'done' ? ['notDone'] : []),
    ...(status === 'dismissed' ? ['restore'] : []),
    'move',
    'delete',
  ];
}

// The name after "Is this yours? ·" on a meeting's group: the meeting's title when known, else the first row's people, else "Untitled".
export const meetingGroupTitle = (title?: string | null, people?: string | null) =>
  title?.trim() || people?.trim() || UNTITLED;

// Suggested actions grouped by meeting, else by source with a person's own promises ("said:" ids) apart, in first-seen order.
// A group never mixes profiles; its key is the profile and the meeting id or source.
export function actionGroups<
  T extends { id: string; profile: string; meeting_id?: string | null; source?: string | null },
>(rows: T[]): { key: string; rows: T[] }[] {
  const groups: { key: string; rows: T[] }[] = [];
  for (const r of rows) {
    const key = `${r.profile}:${r.meeting_id || `source:${r.source ?? ''}${r.id.startsWith('said:') ? ':said' : ''}`}`;
    const g = groups.find((x) => x.key === key);
    if (g) g.rows.push(r);
    else groups.push({ key, rows: [r] });
  }
  return groups;
}
