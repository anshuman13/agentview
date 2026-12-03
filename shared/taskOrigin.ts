// Where a task came from, for its row meta (Android CodexTasks.kt): the meeting's title when the meeting is known,
// "Slack · <person>" for a Slack task, where the person is people up to the first " · "; otherwise "".
export type OriginRow = { meeting: string | null; source: string | null; people: string | null };

export function taskOrigin(row: OriginRow, meetingTitle: (key: string) => string | null | undefined): string {
  if (row.meeting) {
    const title = meetingTitle(row.meeting)?.trim();
    if (title) return title;
  }
  const person = row.source === 'slack' ? (row.people ?? '').split(' · ')[0].trim() : '';
  return person ? `Slack · ${person}` : '';
}
